// `control`: the control panel. ONE PAGE TODAY — Appearance — and it is a window over
// `color-scheme`, not a second implementation of it.
//
// WHAT A CONTROL PANEL IS FOR HERE, given a terminal command and a tray switch already exist: it is
// the only one of the three that can show a reader WHICH scheme is current and WHAT the third
// choice is. A tray row has one press and so can only toggle (`src/bin/desktop.mjs` carries why
// `auto` is not on it); `color-scheme` with no argument prints the answer but a reader has to know
// the command. A radio list is the shape that answers "what are my options" and "which am I in" at
// once, which is why Windows 7 has a Personalization page at all.
//
// IT SPAWNS `color-scheme` AND WRITES NOTHING. `std.writeScheme` has exactly one caller for one
// reason: whoever writes the file must also signal every live process, and a second writer is a
// second place for that pairing to come apart. So this program's whole effect is an argv — the same
// argv a reader could type — and `--no-spawn` is the control that shows it.
//
// THERE IS NO SECOND PAGE AND NO PAGE LIST. `PAGES` is one row, and a tab strip over one tab is
// chrome standing in for a decision nobody has made; the next page is a row here plus a strip, and
// adding the strip now would be a parameter for a case that does not exist.

import {
  DL_CLEAR, DL_FILL_RECT, DL_STROKE_RECT,
  DLT_BOLD, DLT_MONO, encodeTextRun,
  POLLIN, POLLHUP, POLLERR, POLLNVAL,
  EINTR, EHOSTGONE,
  WEV_KEY, WEV_POINTER, WEV_CLOSE, WEV_DESTROYED, WEV_CLIENT,
  WPTR_DOWN, WPTR_LEAVE, pointerAt,
  WKEY_UP, WKEY_DOWN, WKEY_HOME, WKEY_END, keysymOf, keyBytesOf,
  SIGUSR1, SIG_HANDLE,
  SCHEME_DEFAULT, SCHEME_LIGHT, SCHEME_DARK, SCHEME_NO_PREFERENCE, SCHEME_NAME,
  paletteFor, advanceWidth,
  IDLE_CEILING_MS,
} from "/src/abi.mjs";

/** The PRIMARY button in a `WEV_POINTER`'s `c`, which carries the browser's `event.buttons` mask
 *  verbatim (`pointerAt`). Named here for `src/bin/files.mjs`' `BTN_RIGHT`'s reason: the ABI has no
 *  `WPTR_*` bit for a button, because the mask is already in the record and a second spelling of it
 *  would be two fields that can disagree. */
const BTN_LEFT = 1;

const NAME = "control";

/** The program every switch goes through. Named once; the argv is built from `SCHEME_NAME`, so
 *  there is no second spelling of a scheme word in this file. */
const SCHEME_PROG = "color-scheme";
const BIN_DIR = "/usr/bin";

/**
 * THE CHOICES, IN THE ORDER A READER READS THEM: the two that are a decision, then the one that
 * defers. The same order `color-scheme --help` lists, and for the same reason — `SCHEME_NAME` is the
 * ABI's mapping and this is its PRESENTATION, which is a different fact.
 *
 * A TITLE AND NOTHING ELSE, by instruction. Each row carried a reason line under its title and they
 * are removed: three words a reader already understands do not need a sentence each, and the one
 * that genuinely needs explaining — `Automatic` resolves against a `prefersDark` only the PAGE can
 * read, so window frames follow the browser while program interiors stay light — is documented
 * where a reader goes looking for it, in `src/doc/control.txt`, rather than printed on a control.
 */
const CHOICES = Object.freeze([
  Object.freeze({ scheme: SCHEME_LIGHT, title: "Light" }),
  Object.freeze({ scheme: SCHEME_DARK, title: "Dark" }),
  Object.freeze({ scheme: SCHEME_NO_PREFERENCE, title: "Automatic" }),
]);

/** One page. See the header for why there is no strip over it. */
const PAGES = Object.freeze([Object.freeze({ title: "Appearance", rows: CHOICES })]);

/* ---- the metrics, as one object so a driver outside the process can ask ---------------------- */

const PAD = 12;
const TEXT_PX = 13;
const LEAD = 17;
/** A choice row: a mark and a title line, with air around it. 44 while each row carried a reason
 *  line under its title; one line needs one lead plus the air, and `WIN_H` is derived from it so
 *  the window shrinks with the row rather than keeping the space the reasons used. */
const ROW_H = LEAD + 11;
const HEAD_H = 46;
const FOOT_H = 22;
/** The radio mark's box, square and left of the text. */
const MARK = 14;

const WIN_W = 420;
const WIN_H = HEAD_H + ROW_H * CHOICES.length + FOOT_H + PAD * 2;

/**
 * THE ROW GEOMETRY, EXPORTED, AND `rowAtPoint` IS `rowBox`' DECLARED INVERSE.
 *
 * A hit test and not a quantizer, which is `cellAtPoint`'s rule (320): a press on the padding
 * between two rows selects nothing and answers -1, because there is no drop here to round to the
 * nearest anything. A press anywhere inside a row's band picks it, the mark included — the mark is
 * a drawing of the state and was never the target.
 */
export const CONTROL_METRICS = Object.freeze({
  PAD, TEXT_PX, LEAD, ROW_H, HEAD_H, FOOT_H, MARK, WIN_W, WIN_H,
  rowsTop: () => PAD + HEAD_H,
  rowBox: (n) => Object.freeze({
    x: PAD, y: PAD + HEAD_H + n * ROW_H, w: WIN_W - PAD * 2, h: ROW_H,
  }),
  /** The row a point in SURFACE px is in, or -1. */
  rowAtPoint: (x, y, count = CHOICES.length) => {
    if (x < PAD || x > WIN_W - PAD) return -1;
    const top = PAD + HEAD_H;
    if (y < top) return -1;
    const n = Math.floor((y - top) / ROW_H);
    return n >= 0 && n < count ? n : -1;
  },
  /** The y a row's title sits at: CENTRED in the band rather than 4 px from its top, which is
   *  where it sat when a reason line held the rest. Derived from `ROW_H`, so the two cannot come
   *  apart. */
  titleY: (n) => PAD + HEAD_H + n * ROW_H + Math.round((ROW_H - LEAD) / 2),
  markBox: (n) => Object.freeze({
    x: PAD + 6,
    y: PAD + HEAD_H + n * ROW_H + Math.round((ROW_H - MARK) / 2),
    w: MARK, h: MARK,
  }),
  choices: CHOICES.map((c) => c.title),
  pages: PAGES.map((p) => p.title),
});

/* ---- the palette ----------------------------------------------------------------------------- */

let pal = paletteFor(SCHEME_DEFAULT);
let PAPER = pal.PAPER;
let INK = pal.INK;
let INK_DIM = pal.INK_DIM;
let HEAD_INK = pal.HEAD_INK;
let RULE = pal.RULE;
let PLATE = pal.PLATE;
let SELECT_PLATE = pal.SELECT_PLATE;
let FOCUS_RING = pal.FOCUS_RING;
let OK_INK = pal.OK_INK;
let FAIL_INK = pal.FAIL_INK;

/**
 * Rebind every colour this program draws with. `src/bin/editor.mjs`'s own `bindPalette` carries the
 * full argument; the short of it is that `PROGRAM_IMPORTS` is `["/src/abi.mjs"]` and the metrics
 * object is frozen at module load, so a program reads its palette at MODULE scope and a scheme
 * change has to rebind rather than re-import.
 */
function bindPalette(scheme, prefersDark = false) {
  pal = paletteFor(scheme, prefersDark);
  PAPER = pal.PAPER;
  INK = pal.INK;
  INK_DIM = pal.INK_DIM;
  HEAD_INK = pal.HEAD_INK;
  RULE = pal.RULE;
  /** A row's own ground, a shade off `PAPER` so the list reads as rows without a rule per row. */
  PLATE = pal.PLATE;
  /** The chosen row's band, which is the one thing on this page that says which scheme is live. */
  SELECT_PLATE = pal.SELECT_PLATE;
  /** The keyboard cursor, drawn as an outline so it is visible ON the selected band too. */
  FOCUS_RING = pal.FOCUS_RING;
  /** A write that landed, and one that was refused. Both are drawn: a control panel whose button
   *  does nothing visible is the live-looking-button defect. */
  OK_INK = pal.OK_INK;
  FAIL_INK = pal.FAIL_INK;
}

/* ---- the program ------------------------------------------------------------------------------ */

const POLL_MS = 120;
/** The watchdog, as `src/abi.mjs` declares it for every windowed program. `-c` overrides it;
 *  see `IDLE_CEILING_MS` for why it bounds idle time and why a reader must never reach it. */
const CEILING_MS_DEFAULT = IDLE_CEILING_MS;

const USAGE = [
  `usage: ${NAME} [--ceiling MS]`,
  "",
  "  The control panel. One page: Appearance, which chooses the colour scheme.",
  "",
  "  up/down   move the cursor",
  "  enter     choose the row under the cursor",
  "  q         quit",
  "",
  `  --no-spawn    choose nothing: the row is marked and \`${SCHEME_PROG}\` is never run.`,
  "                The control — a reader sees the mark move and nothing else change.",
  "  --ceiling MS  give up after MS of nobody touching the window.",
].join("\n");

export function run(env) {
  const std = env.std;
  let noSpawn = false;
  const rest = [];
  let endOfOptions = false;
  const argv = (env.argv || []).slice(1).map(String);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!endOfOptions) {
      if (arg === "--") { endOfOptions = true; rest.push(arg); continue; }
      if (arg === "--help") { std.say(env, `${USAGE}\n`); return { exit: 0, help: true }; }
      if (arg === "--no-spawn") { noSpawn = true; continue; }
    }
    rest.push(arg);
  }
  const { flags, bad } = std.getopt(rest, "c:");
  if (bad) {
    return { exit: std.complain(env, NAME, null, `unknown option ${bad}`, std.EXIT_USAGE) };
  }
  const ceiling = Number(flags.c) > 0 ? Number(flags.c) : CEILING_MS_DEFAULT;

  const account = {
    program: NAME, pid: env.pid, win: -1, fd: -1,
    /** The scheme the file says, as a WORD, and whether a file said it. */
    scheme: "", schemeFromFile: false, schemeWhy: "",
    /** How many times a signal made this window re-read the setting and repaint. The only evidence
     *  a check has that the broadcast reached a window that is not the one that sent it. */
    schemeReloads: 0,
    /** Rows chosen, and the pids they started. A choice that spawned nothing is `refusals`' row. */
    chosen: [], launched: [], refusals: [],
    /** Which world this run is in, so a control that forgot its flag cannot read as a pass. */
    noSpawn,
    cursor: 0, paints: 0, why: "",
  };

  const schemePath = std.schemePathFor(std.sessionDir(env).dir);
  let scheme = SCHEME_DEFAULT;
  /** `prefersDark` is FALSE in every process and that is not a shortcut — `matchMedia` does not
   *  exist in a process realm (M6). The `Automatic` row's own reason says so on screen. */
  const prefersDark = false;

  /** Re-read the setting and rebind. Returns whether anything moved, so an unrelated signal costs a
   *  file read and not a repaint. */
  const applyScheme = () => {
    const got = std.readScheme(env, schemePath);
    account.scheme = SCHEME_NAME[got.scheme] || String(got.scheme);
    account.schemeFromFile = got.fromFile;
    account.schemeWhy = got.why;
    if (got.scheme === scheme) return false;
    scheme = got.scheme;
    bindPalette(scheme, prefersDark);
    return true;
  };

  const made = env.win.create({
    title: "Control Panel", w: WIN_W, h: WIN_H,
    x: std.WIN_ORIGIN_X, y: std.WIN_ORIGIN_Y,
  });
  if (typeof made === "number") {
    return { exit: 2, ...account, why: `win_create: ${std.errnoName(made)}`, errno: -made };
  }
  account.win = made.win;
  account.fd = made.fd;
  // Scale 1 for the first surface, which is `src/bin/wchan.mjs`' reason: `win_surface` takes device
  // px and the only route to the ratio is a `WEV_CLIENT` this window has not had yet.
  const surf = env.win.surface(made.fd, WIN_W, WIN_H);
  if (surf < 0) {
    env.win.destroy(made.fd);
    return { exit: 3, ...account, why: `win_surface: ${std.errnoName(surf)}`, errno: -surf };
  }

  /** The device-px ratio, as the window reports it. 1 until the first `WEV_CLIENT`. */
  let S = 1;
  const px = (v) => Math.round(v * S);

  let cursor = 0;
  let note = "";
  let noteOk = true;
  /** Which row the pointer is over, so a reader can see what a press will take. -1 for none. */
  let hover = -1;

  const choiceAt = (n) => CHOICES[n] || null;
  const currentRow = () => CHOICES.findIndex((c) => c.scheme === scheme);

  const paint = () => {
    const ops = [{ op: DL_CLEAR, a0: PAPER }];
    const hair = Math.max(1, px(1));
    const chosen = currentRow();

    ops.push(...encodeTextRun(PAGES[0].title, {
      x: px(PAD), y: px(PAD), size: px(TEXT_PX + 3), rgba: INK, flags: DLT_BOLD,
    }));
    ops.push(...encodeTextRun("Choose how windows and programs are coloured.", {
      x: px(PAD), y: px(PAD + LEAD + 4), size: px(TEXT_PX), rgba: INK_DIM,
    }));
    ops.push({
      op: DL_FILL_RECT, a0: px(PAD), a1: px(PAD + HEAD_H - 6),
      a2: px(WIN_W - PAD * 2), a3: hair, a4: RULE,
    });

    CHOICES.forEach((choice, n) => {
      const box = CONTROL_METRICS.rowBox(n);
      const isChosen = n === chosen;
      const ground = isChosen ? SELECT_PLATE : (n === hover ? PLATE : PAPER);
      if (ground !== PAPER) {
        ops.push({
          op: DL_FILL_RECT, a0: px(box.x), a1: px(box.y), a2: px(box.w), a3: px(box.h - 4),
          a4: ground,
        });
      }
      if (n === cursor) {
        ops.push({
          op: DL_STROKE_RECT, a0: px(box.x), a1: px(box.y), a2: px(box.w), a3: px(box.h - 4),
          a4: FOCUS_RING, a5: hair,
        });
      }
      /* THE MARK IS A BOX AND A FILL AND NOT A GLYPH. There is no circle op and no path op in the
       * display list, so a radio button is two rectangles — and a filled inner square under a
       * stroked outer one reads as chosen at 13 px, which a dot drawn from four fills does not. */
      const mark = CONTROL_METRICS.markBox(n);
      ops.push({
        op: DL_STROKE_RECT, a0: px(mark.x), a1: px(mark.y), a2: px(mark.w), a3: px(mark.h),
        a4: isChosen ? INK : INK_DIM, a5: hair,
      });
      if (isChosen) {
        const in4 = 4;
        ops.push({
          op: DL_FILL_RECT, a0: px(mark.x + in4), a1: px(mark.y + in4),
          a2: px(mark.w - in4 * 2), a3: px(mark.h - in4 * 2), a4: INK,
        });
      }
      const textX = mark.x + MARK + 8;
      ops.push(...encodeTextRun(choice.title, {
        x: px(textX), y: px(CONTROL_METRICS.titleY(n)), size: px(TEXT_PX),
        rgba: INK, flags: DLT_BOLD,
      }));
    });

    /* THE FOOT SAYS WHAT HAPPENED AND WHERE THE SETTING LIVES — the second half being what makes
     * this page honest about not owning the value: a reader can go and read the same file. */
    const foot = note
      || `${schemePath}${account.schemeFromFile ? "" : " (no file yet)"}`
        + ` \u00b7 ${std.docPathFor(NAME)}`;
    ops.push(...encodeTextRun(foot, {
      x: px(PAD), y: px(WIN_H - FOOT_H - PAD + 4), size: px(TEXT_PX - 2),
      rgba: note ? (noteOk ? OK_INK : FAIL_INK) : INK_DIM, flags: DLT_MONO,
    }));

    account.paints += 1;
    return env.win.draw(made.fd, ops);
  };

  /** Choose row `n`: run `color-scheme <word>`. The write, the signal and the re-read are all that
   *  program's; this returns only what to say about the attempt. */
  const choose = (n) => {
    const choice = choiceAt(n);
    if (!choice) return false;
    const word = SCHEME_NAME[choice.scheme];
    account.chosen.push(word);
    if (noSpawn) {
      /* THE CONTROL'S OWN BRANCH, AND IT MARKS NOTHING. The mark is derived from the FILE, so a
       * run that spawns nothing leaves the list showing the scheme that is still live — which is
       * exactly the defect a reader would report if the spawn silently failed. Saying so is what
       * separates the control from a broken panel. */
      note = `--no-spawn: ${SCHEME_PROG} ${word} was not run`;
      noteOk = false;
      return true;
    }
    const path = `${BIN_DIR}/${SCHEME_PROG}`;
    const pid = env.proc.spawn(path, [SCHEME_PROG, word, "--quiet"]);
    if (pid < 0) {
      account.refusals.push(`spawn ${path}: ${std.errnoName(pid)}`);
      note = `${SCHEME_PROG} ${word}: ${std.errnoName(pid)}`;
      noteOk = false;
      return true;
    }
    account.launched.push({ pid, word });
    /* THE MARK IS NOT MOVED HERE. `color-scheme` writes the file and then signals this process
     * among all the others, so the next -EINTR re-reads it and `applyScheme` moves the mark. A
     * panel that marked the row optimistically would show a choice that a refused write never
     * made. */
    note = `${SCHEME_PROG} ${word} -> pid ${pid}`;
    noteOk = true;
    return true;
  };

  /* ARMED BEFORE THE FIRST READ, so a switch thrown between the two is not lost: `SIGUSR1` is
   * absent from `FATAL_DEFAULT`, so a process still on `SIG_DFL` DISCARDS it at the next syscall
   * entry and would stay on the old scheme until something else woke it. */
  env.proc.sigaction(SIGUSR1, SIG_HANDLE);
  applyScheme();
  bindPalette(scheme, prefersDark);
  cursor = Math.max(0, currentRow());
  account.cursor = cursor;
  paint();
  std.say(env, `${NAME}: win ${made.win} on fd ${made.fd}, scheme ${account.scheme}, `
    + `${schemePath}\n`);

  let lastWake = performance.now();
  for (;;) {
    if (performance.now() - lastWake > ceiling) {
      account.why = `idle for ${ceiling} ms`;
      break;
    }
    /* NOT WRAPPED IN `unInterrupted`, AND THAT IS THE WHOLE MECHANISM — `src/bin/editor.mjs` carries
     * the full argument. A pending signal answers -EINTR WITHOUT ISSUING THE CALL and clears the
     * bit, so the retry makes the second poll succeed and this loop never learns a signal arrived. */
    const got = env.tty.poll([{ fd: made.fd, events: POLLIN }], POLL_MS);
    if (typeof got === "number") {
      if (got === -EINTR) {
        if (applyScheme()) { account.schemeReloads += 1; paint(); }
        continue;
      }
      account.why = `poll: ${std.errnoName(got)}`;
      break;
    }
    const rev = got.fds[0].revents;
    if (rev & (POLLHUP | POLLERR | POLLNVAL)) { account.why = "the window went away"; break; }
    if (!(rev & POLLIN)) continue;
    const evs = env.win.read(made.fd);
    if (typeof evs === "number") {
      if (evs === -EHOSTGONE) { account.why = "the window was destroyed"; break; }
      if (evs !== -EINTR) { account.why = `read(win): ${std.errnoName(evs)}`; break; }
      continue;
    }
    /* ONE RE-SURFACE PER BATCH AND NOT PER EVENT, which is `std.lastClientEvent`'s whole reason: a
     * resize that moves the pointer interleaves records, so the kernel's tail replacement stops
     * applying and a caller acting per event rebuilds the canvas once per intermediate size. */
    const client = std.lastClientEvent(evs);
    if (client) {
      const got = std.resurface(env, made.fd, client);
      if (got.ok) { S = got.dpr; paint(); }
      // A REFUSAL IS PERMANENT AND THE PREVIOUS SURFACE IS STILL THERE, so the existing `S` and
      // layout stay and the refusal is recorded rather than retried (`std.resurface`).
      else account.refusals.push(`win_surface: ${std.errnoName(-got.errno)}`);
    }
    let done = false;
    for (const ev of evs) {
      lastWake = performance.now();
      if (ev.type === WEV_CLOSE || ev.type === WEV_DESTROYED) {
        account.why = ev.type === WEV_CLOSE ? "the reader closed it" : "the window was destroyed";
        done = true;
        break;
      }
      if (ev.type === WEV_KEY) {
        const sym = keysymOf(ev);
        if (sym) {
          const last = CHOICES.length - 1;
          let to = cursor;
          if (sym === WKEY_DOWN) to = Math.min(last, cursor + 1);
          else if (sym === WKEY_UP) to = Math.max(0, cursor - 1);
          else if (sym === WKEY_HOME) to = 0;
          else if (sym === WKEY_END) to = last;
          if (to !== cursor) { cursor = to; account.cursor = cursor; paint(); }
          continue;
        }
        const text = new TextDecoder().decode(keyBytesOf(ev));
        if (text === "q") { account.why = "the reader asked to quit"; done = true; break; }
        // ENTER IS A BYTE AND NOT A KEYSYM, which is the ABI's own split: `bytesForKey` spells it
        // 10, so a keysym row for it would take the key from every program that reads bytes (299).
        if (text === "\n" || text === " ") { if (choose(cursor)) paint(); }
        continue;
      }
      if (ev.type === WEV_POINTER) {
        /* `ev.mods` AND NOT `pointerAt(ev).mods`, WHICH DOES NOT EXIST. `pointerAt` returns
         * `{x, y, buttons}` only (`src/abi.mjs`), so a test against `p.mods` is a test against
         * `undefined` — it is always 0, every press falls through to the hover branch, and the panel
         * draws a perfectly correct row that nothing can choose. Measured: `theControlPanelOpens`
         * held and all three of its switch clauses failed, which is the live-looking-button defect
         * with the button drawn by this program. `src/bin/files.mjs` reads `ev.mods` directly. */
        if (ev.mods & WPTR_LEAVE) {
          // `a`/`b` ARE NOT A POSITION ON A LEAVE (304), so the point is never read here.
          if (hover !== -1) { hover = -1; paint(); }
          continue;
        }
        /* `std.cssPointAt` AND NOT `p.x / S`: `pointerAt` returns SURFACE px while every constant in
         * `CONTROL_METRICS` is CSS px, and the sign extension and the division are both required —
         * a program doing one without the other gets four billion CSS pixels (`src/libos/std.mjs`). */
        const at = std.cssPointAt(ev, S);
        const n = CONTROL_METRICS.rowAtPoint(at.x, at.y);
        const p = pointerAt(ev);
        if (ev.mods & WPTR_DOWN) {
          if ((p.buttons & BTN_LEFT) && n >= 0) {
            cursor = n;
            account.cursor = cursor;
            choose(n);
            paint();
          }
          continue;
        }
        if (n !== hover) { hover = n; paint(); }
      }
    }
    if (done) break;
  }

  env.win.destroy(made.fd);
  std.say(env, `${NAME}: ${account.why || "done"}; scheme ${account.scheme}, `
    + `${account.chosen.length} chosen, ${account.schemeReloads} reload(s)\n`);
  return { exit: 0, ...account };
}
