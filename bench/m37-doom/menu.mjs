// Can a reader READ the controls, change them, and start the level again without quitting?
//
//   node --loader ./bench/m20-verbs/loader.mjs bench/m37-doom/menu.mjs
//   node --loader ./bench/m20-verbs/loader.mjs bench/m37-doom/menu.mjs --controls
//   node --loader ./bench/m20-verbs/loader.mjs bench/m37-doom/menu.mjs --control menu-never-pauses
//
// THREE SUBJECTS AND EACH FAILS SILENTLY IN ITS OWN WAY.
//
// A MENU that does not take the key it acted on is invisible as a defect: every clause about the
// cursor still passes, and the symptom is a reader who opens the page and finds the player has
// walked. So `took` is asserted beside every outcome, and `--control menu-lets-keys-through` is the
// world where the responder answers but the game hears the key too.
//
// A REBIND that does not steal the key is worse than one that fails. The page shows the new
// binding, `actionFor` answers the OLD action, and nothing anywhere raises -- the reader
// presses the
// key they just chose and the wrong thing happens. The clause that separates those two worlds is
// not "forward is now i", which holds in both; it is "`w` names nothing".
//
// A PAUSE is only visible in what did NOT happen, so it cannot be proven by reading the menu. It is
// driven here end to end -- `run(env)` over a real WAD with a scripted keyboard -- and the reading
// is a MONSTER's position and the world's tic count across frames the program went on drawing. A
// port that merely stopped rendering satisfies every other figure.
//
// And the three negative controls are each declared against what they must move AND must not: the
// first version of `menu-never-pauses` moved `ticsWhileOpen` and also `menuPixels`, because the
// patch it applied stopped the drawing too -- a control that breaks two things proves neither.

import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import {
  WEV_KEY, WEV_POINTER, WMOD_RELEASE, WMOD_SHIFT, WMOD_CTRL, WMOD_ALT,
  WKEY_UP, WKEY_DOWN, WKEY_LEFT, WKEY_RIGHT,
  DOBJ_BITMAP, POLLIN, O_RDONLY, O_WRONLY, O_CREAT, O_TRUNC, E, S_IFDIR, S_IFREG,
} from "../../src/abi.mjs";
import * as std from "../../src/libos/std.mjs";

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..");
/** THE SHIPPED WAD AND NOT THE SOURCE IWAD, which is the point of half this file: the menu's
 *  artwork is only in `src/share/doom/doom1.wad` because `scripts/trimwad.mjs` was told to carry
 *  it, and a probe pointed at Freedoom's full file would pass over a trim that dropped every
 *  `M_*` lump. */
const WAD = path.join(REPO, "src", "share", "doom", "doom1.wad");
const SRC = path.join(REPO, "src", "bin", "doom.mjs");

const results = [];
const ok = (name, cond, detail) => {
  results.push({ name, ok: Boolean(cond), detail });
  console.log(`${cond ? "ok  " : "FAIL"} ${name}`);
  if (!cond) console.log(`       ${JSON.stringify(detail)}`);
  return Boolean(cond);
};

const raw = new Uint8Array(fs.readFileSync(WAD));

/** The Mouse row's distance from the top of the controls page, read off the module's own table. */
const probeMod = await import("../../src/bin/doom.mjs");
const CONTROL_ROWS_BEFORE_MOUSE = probeMod.MENUS.controls
  .items({ binds: probeMod.makeBinds() })
  // The SELECTABLE rows, not the raw index: the cursor skips a spacer, so counting rows counts one
  // too many and the script lands on whatever sits past the Mouse row.
  .filter((row) => row.status !== probeMod.ITEM_SKIP)
  .findIndex((row) => row.label === "Mouse");

/** A key event as the kernel builds one: a keysym rides `c`, a byte count `a` and the bytes `b`. */
const keyEv = (ch, mods = 0) => ({ type: WEV_KEY, a: 1, b: ch.charCodeAt(0), c: 0, mods });
const symEv = (sym, mods = 0) => ({ type: WEV_KEY, a: 0, b: 0, c: sym, mods });
const ESC = () => keyEv("\u001b");
const ENTER = () => keyEv("\n");
const BACK = () => keyEv("\u007f");

/* ---- §1 the pure half: the font, the responder, the table, the file ------------------------- */

/**
 * The character the default fire key delivers, read out of the program and never spelled here.
 *
 * A rig that spells a binding is a second definition of it, and the first thing a second definition
 * does is stop matching: moving the default off `f` turned the banked-fight clause into a clause
 * about a key bound to nothing, which reads as a restart defect rather than as a stale rig.
 * `KEY_TOKENS` resolves a named token to the character the ABI delivers; a letter token already is
 * that character. Two callers -- `readingsOf` and `drivenOf` -- so it is one function and not a
 * `const` in each.
 */
function fireKeyOf(mod) {
  const token = mod.DEFAULT_BINDS.fire[0];
  const ch = Object.prototype.hasOwnProperty.call(mod.KEY_TOKENS, token)
    ? mod.KEY_TOKENS[token] : token;
  if (!ch || ch.length !== 1) throw new Error(`fire is bound to ${token}, which is not one key`);
  return ch;
}

function readingsOf(mod) {
  const wad = mod.parseWad(raw);
  const lvl = mod.readLevel(wad, "E1M1");
  const out = {};

  const FIRE = fireKeyOf(mod);
  /* Published so the clash clause can assert the row kept its own default rather than a letter:
   * the claim there is that a refused parse changes nothing, not that fire is `f`. */
  out.fireDefault = mod.DEFAULT_BINDS.fire[0];

  /* ---- the font ---------------------------------------------------------------------------- */

  {
    const r = mod.makeRenderer(wad, lvl);
    // Every glyph `hu_font` claims, resolved out of the SHIPPED WAD. One absent glyph draws
    // nothing and advances nothing, so a word loses a letter and the rest of the row shifts left.
    let have = 0;
    for (let c = mod.HU_FONTSTART; c < mod.HU_FONTSTART + mod.HU_FONTSIZE; c += 1) {
      if (mod.fontPatch(r, c)) have += 1;
    }
    out.glyphs = have;
    out.fontHeight = mod.fontHeight(r);

    /* `M_StringWidth` against what `M_WriteText` actually advanced. The two are separate functions
     * over the same table and every centred thing on these pages is placed by the first and drawn
     * by the second, so a disagreement is a layout nobody chose. Measured by drawing at a known x
     * and finding the rightmost column written. */
    const probe = mod.makeRenderer(wad, lvl);
    probe.frame.fill(0);
    probe.coverage.fill(0);
    const text = "MOVE FORWARD";
    mod.writeText(probe, 10, 10, text);
    let right = -1;
    for (let x = 0; x < 320; x += 1) {
      for (let y = 10; y < 10 + out.fontHeight; y += 1) {
        if (probe.coverage[y * 320 + x]) { right = Math.max(right, x); break; }
      }
    }
    out.widthSaid = mod.stringWidth(probe, text);
    out.widthDrew = right - 10 + 1;

    // A space has NO glyph in `hu_font` -- the table starts at `!` -- so it must advance 4 and not
    // zero, or every word on every page runs into the next.
    out.spaceAdvance = mod.stringWidth(probe, "A A") - mod.stringWidth(probe, "AA");

    // Lower case is upper-cased rather than dropped: there is no lower-case glyph at all.
    out.caseFolds = mod.stringWidth(probe, "move") === mod.stringWidth(probe, "MOVE") ? 1 : 0;
  }

  /* ---- the cursor and the pages -------------------------------------------------------------- */

  {
    const m = mod.makeMenu();
    const ctx = { binds: mod.makeBinds(), settings: { mouseSens: 26, messages: true } };
    out.closedIgnoresLetters = mod.menuResponder(m, keyEv("w"), ctx).took ? 1 : 0;
    const opened = mod.menuResponder(m, ESC(), ctx);
    out.escapeOpens = opened.opened ? 1 : 0;
    out.escapeTaken = opened.took ? 1 : 0;
    out.openIsActive = m.active ? 1 : 0;
    // Every key is swallowed while it is up, which is what makes the dropped holds necessary.
    out.openTakesLetters = mod.menuResponder(m, keyEv("w"), ctx).took ? 1 : 0;

    /* The cursor SKIPS a `status === -1` row and wraps. The controls page is the one with spacer
     * rows in the middle, so it is the page this is asked on -- on a page with none, a walk that
     * ignored `status` entirely is identical. */
    m.at = "controls";
    m.on.controls = 0;
    const rows = mod.MENUS.controls.items(ctx);
    out.controlSkips = rows.filter((it) => it.status === mod.ITEM_SKIP).length;
    /* Walked as far as there are ROWS the cursor stops on, which is what makes the wrap readable:
     * stepping `rows.length` times walks past the start and lands wherever the remainder falls, so
     * the clause would be asserting arithmetic rather than the wrap. */
    const stops = rows.filter((it) => it.status !== mod.ITEM_SKIP).length;
    const seen = [];
    for (let i = 0; i < stops; i += 1) {
      mod.menuResponder(m, symEv(WKEY_DOWN), ctx);
      seen.push(m.on.controls);
    }
    out.cursorLandedOnSkip = seen.filter((i) => rows[i].status === mod.ITEM_SKIP).length;
    out.cursorWrapped = seen[seen.length - 1] === 0 ? 1 : 0;
    out.cursorStops = new Set(seen).size;

    // Backspace walks `prevMenu`, which is the only way back that is not also a close.
    m.at = "controls";
    mod.menuResponder(m, BACK(), ctx);
    out.backspaceWentTo = m.at;
    out.stillOpenAfterBack = m.active ? 1 : 0;
    /* ...AND BACKSPACE WITH NO PAGE TO GO BACK TO IS A CLOSE, which must be REPORTED as one. The
     * loop clears `paused` on `closed` and on nothing else, so a close that does not say so leaves
     * the world stopped with the menu gone -- every key falling through to a game that cannot tic.
     * `m.active` alone does not separate those worlds; the flag the loop reads is the reading. */
    const backOut = mod.menuResponder(m, BACK(), ctx);
    out.backFromMainClosed = m.active ? 0 : 1;
    out.backFromMainSaidClosed = backOut.closed ? 1 : 0;
    m.active = true;
    m.at = "controls";
    // ...and Escape closes from anywhere.
    mod.menuResponder(m, ESC(), ctx);
    out.escapeCloses = m.active ? 0 : 1;
  }

/* ---- New Game, which is the restart ---------------------------------------------------------- */

  {
    const m = mod.makeMenu();
    const ctx = { binds: mod.makeBinds(), settings: { mouseSens: 26, messages: true } };
    mod.menuResponder(m, ESC(), ctx);
    const toSkill = mod.menuResponder(m, ENTER(), ctx);          // New Game is row 0
    out.newGameWentTo = m.at;
    out.newGameRestarted = toSkill.restart === undefined ? 0 : 1;
    // The third row of the skill page is Hurt Me Plenty, which is the default `-k`.
    mod.menuResponder(m, symEv(WKEY_DOWN), ctx);
    mod.menuResponder(m, symEv(WKEY_DOWN), ctx);
    const chose = mod.menuResponder(m, ENTER(), ctx);
    out.skillChosen = chose.restart;
    out.skillCount = mod.MENUS.skill.items(ctx).length;
  }

  /* ---- the slider and the toggle ----------------------------------------------------------- */

  {
    const m = mod.makeMenu();
    const ctx = { binds: mod.makeBinds(), settings: { mouseSens: 26, messages: true } };
    m.active = true;
    m.at = "options";
    m.on.options = 0;
    const said = mod.menuResponder(m, ENTER(), ctx);
    out.messagesOff = ctx.settings.messages ? 1 : 0;
    // The notice is FORCED, or the one message saying messages are off is the one hidden by it.
    out.offNoticeForced = said.force ? 1 : 0;
    mod.menuResponder(m, ENTER(), ctx);
    out.messagesBack = ctx.settings.messages ? 1 : 0;

    m.on.options = 1;
    /* The arrows reach a routine on a `status === 2` row and nowhere else, so this is asked on the
     * slider AND on the row above it: a port that handed every row to its routine moves both. */
    mod.menuResponder(m, symEv(WKEY_RIGHT), ctx);
    out.sliderUp = ctx.settings.mouseSens;
    mod.menuResponder(m, symEv(WKEY_LEFT), ctx);
    mod.menuResponder(m, symEv(WKEY_LEFT), ctx);
    out.sliderDown = ctx.settings.mouseSens;
    m.on.options = 0;
    const before = ctx.settings.messages;
    mod.menuResponder(m, symEv(WKEY_RIGHT), ctx);
    out.arrowOnActRowDidNothing = ctx.settings.messages === before ? 1 : 0;

    /* ENTER ON A SLIDER ROW IS `routine(1)`, A LITERAL ONE. `M_Responder` passes the item index
     * only to a `status == 1` row; passing it to both worked by coincidence here, the slider being
     * row 1 of its page, and would have silently started DECREMENTING the moment a row was added
     * above it. Read by driving the row at a known index and asking which way it went. */
    m.on.options = 1;
    const was = ctx.settings.mouseSens;
    mod.menuResponder(m, ENTER(), ctx);
    out.enterOnSliderStep = ctx.settings.mouseSens - was;
    /* ...AND THE READING THAT SEPARATES IT FROM THE COINCIDENCE. Mouse Sensitivity IS row 1, so
     * `routine(1)` and `routine(itemOn)` agree on the real page and no clause over it can tell
     * them apart. A synthetic arrows row at index 0 can, and `choose` is exported for exactly
     * that -- it reports the choice it was handed. */
    m.on.options = 0;
    out.sliderChoice = mod.choose(m, {
      status: mod.ITEM_ARROWS, label: "", act: (c, choice) => ({ choice }),
    }, ctx).choice;

    // Both ends clamp, and the dot stays on the thermo at both.
    ctx.settings.mouseSens = 0;
    mod.menuResponder(m, symEv(WKEY_LEFT), ctx);
    out.clampLow = ctx.settings.mouseSens;
    ctx.settings.mouseSens = mod.MOUSE_SENS_MAX;
    m.on.options = 1;
    mod.menuResponder(m, symEv(WKEY_RIGHT), ctx);
    out.clampHigh = ctx.settings.mouseSens === mod.MOUSE_SENS_MAX ? 1 : 0;
    out.dotAtZero = mod.thermoDot(0);
    out.dotAtMax = mod.thermoDot(mod.MOUSE_SENS_MAX);
  }

  /* ---- the rebind, which is what the page is for ------------------------------------------- */

  {
    const m = mod.makeMenu();
    const ctx = { binds: mod.makeBinds(), settings: { mouseSens: 26, messages: true } };
    m.active = true;
    m.at = "controls";
    m.on.controls = 0;                                   // Move forward
    mod.menuResponder(m, ENTER(), ctx);
    out.promptUp = m.binding === "forward" ? 1 : 0;
    const bound = mod.menuResponder(m, keyEv("i"), ctx);
    out.promptGone = m.binding === "" ? 1 : 0;
    out.rebound = bound.rebound ? 1 : 0;
    out.forwardNow = ctx.binds.forward.join(",");
    // THE CLAUSE THAT SEPARATES A REBIND FROM A SECOND BINDING: the new key answers, and the old
    // one answers NOTHING. `forwardNow` alone holds in a world where `w` still walks.
    out.iIsForward = mod.actionFor(keyEv("i"), ctx.binds) || "";
    out.wIsNothing = mod.actionFor(keyEv("w"), ctx.binds) === null ? 1 : 0;
    out.upIsNothing = mod.actionFor(symEv(WKEY_UP), ctx.binds) === null ? 1 : 0;
    // ...and the whole intent still composes, which is the thing `handleKey` reads.
    out.iIntent = (mod.intentFor(keyEv("i"), ctx.binds) || {}).action || "";

    // A key another action holds is TAKEN from it, or two rows claim one key and the second
    // is dead.
    m.on.controls = 1;                                   // Move backward
    mod.menuResponder(m, ENTER(), ctx);
    mod.menuResponder(m, keyEv("i"), ctx);
    out.stolenFromForward = ctx.binds.forward.length;
    out.backNow = ctx.binds.back.join(",");
    // THE CONSEQUENCE of the steal, which `stolenFromForward` only implies: with two rows
    // claiming `i`, `actionFor` answers the first one `Object.entries` reaches.
    out.iAfterSteal = mod.actionFor(keyEv("i"), ctx.binds) || "";

    // Escape cancels the prompt and binds nothing.
    m.on.controls = 2;
    const wasTurn = ctx.binds.turnLeft.join(",");
    mod.menuResponder(m, ENTER(), ctx);
    mod.menuResponder(m, ESC(), ctx);
    out.cancelKeptBinding = ctx.binds.turnLeft.join(",") === wasTurn ? 1 : 0;
    out.cancelClosedPrompt = m.binding === "" ? 1 : 0;
    out.cancelLeftMenuOpen = m.active ? 1 : 0;

    // Reset puts every row back, including the two that were stolen from.
    m.on.controls = mod.CONTROL_PAGE_ROWS.length + 3;    // Reset to defaults
    const reset = mod.menuResponder(m, ENTER(), ctx);
    out.resetSaid = reset.rebound ? 1 : 0;
    out.resetMatchesDefaults = mod.BINDABLE
      .every((a) => ctx.binds[a].join(",") === mod.DEFAULT_BINDS[a].join(",")) ? 1 : 0;

    /* EVERY ROW IS A READER'S NOW, so a clash is a STEAL and the only refusals left are the two
     * that cannot WORK. `map`, `quit` and the weapon digits were refused because the first was
     * bound to nothing, the second was hardcoded in a vanilla that quit on F10, and the third was
     * a second table `actionFor` read first -- and none of those is an argument about this
     * program, which is what a reader pointed out. */
    const useAt = mod.CONTROL_PAGE_ROWS.indexOf("use");
    m.on.controls = useAt;
    mod.menuResponder(m, ENTER(), ctx);
    const tab = mod.menuResponder(m, keyEv("\t"), ctx);
    out.tabTaken = tab.rebound ? 1 : 0;
    out.useIsTab = ctx.binds.use.join(",");
    // A digit STEALS from its weapon row rather than being refused, and the row it left is empty --
    // which the page shows as `-` and `parseConfigText` names, so nothing is lost silently.
    mod.menuResponder(m, ENTER(), ctx);
    const digit = mod.menuResponder(m, keyEv("1"), ctx);
    out.digitTaken = digit.rebound ? 1 : 0;
    out.weapon1Emptied = ctx.binds.weapon1.length;
    out.useIsDigit = ctx.binds.use.join(",");
    // ...and quit is an ordinary row: `x` moves onto `fire` and off `quit`.
    const fireAt = mod.CONTROL_PAGE_ROWS.indexOf("fire");
    m.on.controls = fireAt;
    mod.menuResponder(m, ENTER(), ctx);
    const exKey = mod.menuResponder(m, keyEv("x"), ctx);
    out.quitKeyTaken = exKey.rebound ? 1 : 0;
    out.fireIsX = ctx.binds.fire.join(",");
    out.quitEmptied = ctx.binds.quit.length;

    /* THE TWO REFUSALS THAT REMAIN, and both are about what the row can READ. A modifier row bound
     * to a letter would have `thrustHeld` asking `mods` for a bit no letter sets; a key row bound
     * to a modifier would wait for a press that cannot arrive (393). */
    for (const [action, keys] of Object.entries(mod.DEFAULT_BINDS)) {
      ctx.binds[action] = keys.slice();
    }
    const runAt = mod.CONTROL_PAGE_ROWS.indexOf("run");
    m.on.controls = runAt;
    mod.menuResponder(m, ENTER(), ctx);
    const letterOnRun = mod.menuResponder(m, keyEv("k"), ctx);
    out.runRefusedLetter = letterOnRun.rebound ? 0 : 1;
    out.runRefusalSaid = letterOnRun.said || "";
    out.runRefusalForced = letterOnRun.force ? 1 : 0;
    out.runKept = ctx.binds.run.join(",");
    out.keyRowRefusesMod = mod.bindRefusal(ctx.binds, "forward", "SHIFT") ? 1 : 0;
    out.modRowTakesMod = mod.bindRefusal(ctx.binds, "run", "CTRL") === "" ? 1 : 0;

    // A release is swallowed and does nothing: every one carries its press's own bytes.
    m.on.controls = 0;
    mod.menuResponder(m, ENTER(), ctx);
    const lift = mod.menuResponder(m, keyEv("k", WMOD_RELEASE), ctx);
    out.releaseTaken = lift.took ? 1 : 0;
    out.releaseBoundNothing = m.binding === "forward" ? 1 : 0;
  }

  /* ---- run and strafe, which carry either spelling ------------------------------------------ */

  {
    const binds = mod.makeBinds();
    // The DEFAULT is a modifier, read off the `mods` word of the event it modifies.
    out.runByMod = mod.modifierOn(binds, "run", WMOD_SHIFT) ? 1 : 0;
    out.runNotByOther = mod.modifierOn(binds, "run", WMOD_CTRL) ? 1 : 0;
    out.strafeByMod = mod.modifierOn(binds, "strafe", WMOD_ALT) ? 1 : 0;
    // The arrows CYCLE the four, which is the only gesture that can reach a modifier: a bare one
    // reaches a process as nothing at all, so no prompt could ever read the press.
    mod.cycleModifier(binds, "run", 1);
    out.runCycledTo = binds.run.join(",");
    out.runCycledReads = mod.modifierOn(binds, "run", WMOD_CTRL) ? 1 : 0;
    mod.cycleModifier(binds, "run", 0);
    out.runCycledBack = binds.run.join(",");
    // ...and it wraps rather than sticking at an end.
    mod.cycleModifier(binds, "run", 0);
    out.runWrapped = binds.run.join(",");

    /* BOUND TO A KEY, it is an ordinary held row: `actionFor` answers it, `handleKey` notes the
     * hold, and `thrustHeld` samples it LIVE -- which is `G_BuildTiccmd` reading
     * `gamekeydown[key_speed]` every tic rather than at the press. */
    const keyed = mod.makeBinds();
    mod.bindTo(keyed, "run", "r");
    out.runAsKeyNames = mod.actionFor(keyEv("r"), keyed) || "";
    out.runAsKeyNotMod = mod.modifierOn(keyed, "run", WMOD_SHIFT) ? 1 : 0;
    const holds = mod.makeHolds();
    out.runKeyBeforeHold = mod.modifierOn(keyed, "run", 0, holds, 0) ? 1 : 0;
    mod.noteHold(holds, "run", false, 0);
    out.runKeyAfterHold = mod.modifierOn(keyed, "run", 0, holds, 0) ? 1 : 0;
    mod.releaseHold(holds, "run");
    out.runKeyAfterRelease = mod.modifierOn(keyed, "run", 0, holds, 0) ? 1 : 0;

    /* THE LIVE SAMPLE IS THE CLAUSE THAT SEPARATES A PORT READING THE PRESS. A direction pressed
     * BEFORE run goes down must still speed up, which `h.run` alone cannot say. Read as the
     * distance one tic of thrust buys with the run key down against the same tic without it. */
    const lvl2 = lvl;
    const w1 = mod.makeWorld(lvl2);
    const slow = mod.spawnPlayer(lvl2);
    const h1 = mod.makeHolds();
    mod.noteHold(h1, "forward", false, 0);
    mod.thrustHeld(w1, slow, h1, 0, keyed);
    const w2 = mod.makeWorld(lvl2);
    const fast = mod.spawnPlayer(lvl2);
    const h2 = mod.makeHolds();
    mod.noteHold(h2, "forward", false, 0);       // pressed with NO run
    mod.noteHold(h2, "run", false, 0);           // ...and only then is run held
    mod.thrustHeld(w2, fast, h2, 0, keyed);
    const momOf = (who) => Math.round(Math.hypot(who.momx, who.momy) * 1000);
    out.walkMom = momOf(slow);
    out.runMomRatio = Math.round((momOf(fast) / momOf(slow)) * 100);
  }

  /* ---- the weapon rows, which were a second table ------------------------------------------- */

  {
    const binds = mod.makeBinds();
    out.weaponRows = mod.WEAPON_ACTIONS.length;
    out.digitNamesRow = mod.actionFor(keyEv("3"), binds) || "";
    out.digitIsSlot = mod.weaponSlotFor(keyEv("3"), binds);
    // A REBOUND digit selects the slot its ROW names, not the character it used to be: the slot is
    // the row's index, so `actionFor` and `weaponSlotFor` read one table.
    mod.bindTo(binds, "weapon3", "v");
    out.reboundNamesRow = mod.actionFor(keyEv("v"), binds) || "";
    out.reboundIsSlot = mod.weaponSlotFor(keyEv("v"), binds);
    out.oldDigitIsNothing = mod.weaponSlotFor(keyEv("3"), binds);
    /* BOTH FUNCTIONS, because they are two readers of the one table and only one of them was ever
     * the bug: `actionFor` had the digit special case and `weaponSlotFor` had the digit list, so a
     * reading through one says nothing about the other. */
    out.oldDigitNamesNothing = mod.actionFor(keyEv("3"), binds) || "";
  }

  /* ---- which message is up, which is where the flag outlived its message --------------------- */

  {
    const alive = { health: 100 };
    const dead = { health: 0 };
    const up = (said, forced, at, messages) => mod.messageUp(alive, said, forced, 10, at, messages);
    out.msgShown = up("picked up a clip.", false, 10, true);
    out.msgSuppressed = up("picked up a clip.", false, 10, false);
    // The forced one is the notice that says the messages are off, and a rebind's confirmation.
    out.msgForced = up("Messages OFF", true, 10, false);
    // ...and a stale message is gone whether or not it was forced.
    out.msgExpired = up("Messages OFF", true, 10 - mod.MESSAGE_TICS, false);
    // A death notice is a STATE: it does not time out and `showMessages` has never governed it.
    out.msgDead = mod.messageUp(dead, "", false, 10, 10, false);
  }

  /* ---- the tokens, which are the one namespace a binding is written in ---------------------- */

  {
    out.tokenUp = mod.tokenOf(symEv(WKEY_UP));
    out.tokenSpace = mod.tokenOf(keyEv(" "));
    out.tokenTab = mod.tokenOf(keyEv("\t"));
    // A scancode has no case, so a shifted letter is the same binding -- which is also what makes
    // shift-to-run work on a bound key rather than unbinding it.
    out.tokenShifted = mod.tokenOf(keyEv("W"));
    out.tokenComma = mod.tokenOf(keyEv(","));
    // A keysym this program has no row for is NOT silently some character.
    out.tokenF1 = mod.tokenOf({ type: WEV_KEY, a: 0, b: 0, c: 12, mods: 0 });
    out.tokenPointer = mod.tokenOf({ type: WEV_POINTER, a: 1, b: 1, c: 0, mods: 0 });
    out.labelUp = mod.keyLabel("UP");
    out.labelLetter = mod.keyLabel("w");
  }

  /* ---- the config file ---------------------------------------------------------------------- */

  {
    const binds = mod.makeBinds();
    const settings = { mouseSens: 31, messages: false, mouse: false };
    mod.bindTo(binds, "fire", "z");
    const text = mod.formatConfigText(binds, settings);
    const back = mod.parseConfigText(text);
    // The declared inverse, asserted as one: a format whose parse is not its inverse is a file that
    // reads back as the defaults with nothing refused.
    out.roundTripsBinds = mod.BINDABLE
      .every((a) => back.binds[a].join(",") === binds[a].join(",")) ? 1 : 0;
    out.roundTripsSens = back.settings.mouseSens;
    out.roundTripsMessages = back.settings.messages ? 1 : 0;
    out.roundTripsMouse = back.settings.mouse ? 1 : 0;
    out.roundTripClean = back.why === "" ? 1 : 0;
    out.rowsWritten = text.trim().split("\n").filter((l) => !l.startsWith("#")).length;

    // A row that does not parse is NAMED. `M_LoadDefaults` drops one silently, which is what makes
    // a hand-edited file read as a file the program ignored.
    const bad = mod.parseConfigText("key_up NOPE\nmouse_sensitivity 900\nhelp yes\n");
    out.badNamed = bad.why.includes("key_up") && bad.why.includes("mouse_sensitivity")
      && bad.why.includes("help") ? 1 : 0;
    out.badKeptDefaults = bad.binds.forward.join(",") === mod.DEFAULT_BINDS.forward.join(",")
      ? 1 : 0;
    // An action a file leaves with no key at all is a control the page shows and the reader cannot
    // use, so it is reported rather than quietly filled in.
    const none = mod.parseConfigText("key_fire\n");
    out.emptyRowNamed = none.why.includes("fire") ? 1 : 0;
    out.emptyRowKept = none.binds.fire.length;
    // An upper-case token is not `tokenOf`'s output, so a file carrying one is refused rather than
    // read as a key that can never match.
    out.upperTokenRefused = mod.parseConfigText("key_fire F\n").why.includes("key_fire") ? 1 : 0;
    /* A FILE MAY ASK FOR WHAT THE MENU REFUSES, and the same rule has to run here: `key_fire x`
     * would otherwise leave `x` on fire AND on quit, and `actionFor` answers whichever row comes
     * first -- a binding the page shows and the reader cannot use. The row is refused WHOLE and the
     * default stands, which is the only outcome that leaves the table describing the keyboard. */
    const clash = mod.parseConfigText("key_fire SHIFT\nkey_speed k\n");
    out.clashNamed = clash.why.includes("key_fire") && clash.why.includes("key_speed") ? 1 : 0;
    out.clashKeptFire = clash.binds.fire.join(",");
    out.clashKeptRun = clash.binds.run.join(",");
  }

  /* ---- the drawing ------------------------------------------------------------------------- */

  {
    const r = mod.makeRenderer(wad, lvl);
    const m = mod.makeMenu();
    const ctx = { binds: mod.makeBinds(), settings: { mouseSens: 26, messages: true } };
    out.closedDrawsNothing = mod.drawMenu(r, m, ctx);
    m.active = true;
    r.frame.fill(0);
    r.coverage.fill(0);
    out.mainPixels = mod.drawMenu(r, m, ctx);

    // The cursor is ON the row it points at, which is the one thing a reader navigates by. Read as
    // the rows the skull covered against the row the cursor is on.
    const skull = mod.uiPatch(r, "M_SKULL1");
    out.skullFound = skull ? 1 : 0;
    const top = mod.skullTop(mod.MENUS.main.y, mod.fontHeight(r), skull);
    const mid = top + Math.floor(skull.h / 2);
    out.skullStraddlesRow = Math.abs(mid - (mod.MENUS.main.y + Math.floor(mod.fontHeight(r) / 2)))
      <= 1 ? 1 : 0;
    // ...and it moves with the cursor rather than being drawn at a fixed place.
    m.on.main = 2;
    out.skullMovedBy = mod.skullTop(mod.MENUS.main.y + 2 * mod.MENUS.main.lineHeight,
      mod.fontHeight(r), skull) - top;

    /* EVERY PAGE FITS ABOVE THE STATUS BAR, and it is asked of all of them rather than of the one
     * that was tight: a row added to any page is drawn under `STBAR`, which looks like a page with
     * fewer controls than it has rather than like a layout that overflowed. This is what made the
     * weapons their own page -- eighteen bindable rows fit nowhere. */
    m.at = "controls";
    const page = mod.MENUS.controls;
    out.controlRows = page.items(ctx).length;
    out.controlBottom = page.y + out.controlRows * page.lineHeight;
    const bottomOf = (name) => {
      const pg = mod.MENUS[name];
      return pg.y + pg.items(ctx).length * pg.lineHeight;
    };
    out.pagesBelowBar = Object.keys(mod.MENUS)
      .filter((name) => bottomOf(name) > mod.ST_Y).join(",");
    out.controlFitsAboveBar = out.controlBottom <= mod.ST_Y ? 1 : 0;
    out.weaponRowsOnPage = mod.MENUS.weapons.items(ctx).length;

    r.frame.fill(0);
    r.coverage.fill(0);
    m.on.controls = 0;
    out.controlPixels = mod.drawMenu(r, m, ctx);
    /* THE KEY COLUMN IS DRAWN, which is the half the page exists for. Counted as pixels at or right
     * of `keyX`: a page that printed the labels and not the bindings answers every other clause
     * here and tells the reader nothing. */
    let keyCol = 0;
    for (let y = 0; y < 200; y += 1) {
      for (let x = page.keyX; x < 320; x += 1) if (r.coverage[y * 320 + x]) keyCol += 1;
    }
    out.keyColumnPixels = keyCol;

    /* THE PAGE CAN BE READ, which every other clause here is silent about.
     *
     * A page drawn with every glyph in the right place over a lit wall is a page nobody can read,
     * and `drawMenu` returns a pixel count in both worlds. The reading is the font's own body
     * luminance against the 99th-percentile luminance of what is behind it, which is the same
     * relative-luminance formula `mockups/theme.html` holds this system's chrome to.
     *
     * It is asserted against a SEPARATION and not against WCAG's 4.5:1, which is unreachable here
     * and the honest thing to say so: the ink is the IWAD's dark red, so clearing 4.5 needs a
     * background below 0.0019 and even an all-but-black colormap row reads 0.0054. The font's
     * colour is not this program's to change -- the background is. */
    const pal = r.pals[0];
    const lum = (i) => {
      const c = [(pal[i] >>> 24) & 255, (pal[i] >>> 16) & 255, (pal[i] >>> 8) & 255]
        .map((v) => v / 255)
        .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    let ink = 0;
    for (let c = mod.HU_FONTSTART; c < mod.HU_FONTSTART + mod.HU_FONTSIZE; c += 1) {
      const g = mod.fontPatch(r, c);
      if (!g) continue;
      for (let i = 0; i < g.pixels.length; i += 1) {
        if (g.opaque[i]) ink = Math.max(ink, lum(g.pixels[i]));
      }
    }
    const lit = mod.makeRenderer(wad, lvl);
    const who = mod.spawnPlayer(lvl);
    const viewOf = () => ({
      x: who.x, y: who.y, angle: who.angle, z: who.z + mod.VIEW_HEIGHT,
      player: null, missiles: [], splats: [], mobjs: [], drops: [],
    });
    const brightest = () => {
      const seen = [];
      for (let y = 0; y < mod.ST_Y; y += 1) {
        for (let x = 0; x < 320; x += 1) seen.push(lum(lit.frame[y * 320 + x]));
      }
      seen.sort((p, q) => q - p);
      return seen[Math.floor(seen.length * 0.01)];
    };
    /* `dimView` DIRECTLY and not `drawMenu`, which is not a shortcut: the menu's own glyphs are
     * about a seventh of the view and they are the BRIGHTEST thing in it, so a 99th percentile
     * taken after they are drawn measures the text rather than what is behind it -- and would
     * report the dim as doing nothing whatever row it used. */
    mod.renderFrame(lit, viewOf());
    const litBg = brightest();
    mod.dimView(lit, mod.MENU_DIM_ROW);
    const dimBg = brightest();
    out.inkLum = Math.round(ink * 1e4);
    out.litSeparation = Math.round((ink / litBg) * 100);
    out.dimSeparation = Math.round((ink / dimBg) * 100);

    // A prompt REPLACES the page rather than sitting over it, which is `M_Drawer`'s early return.
    r.frame.fill(0);
    r.coverage.fill(0);
    m.binding = "forward";
    out.promptPixels = mod.drawMenu(r, m, ctx);
    let promptRows = 0;
    for (let y = 0; y < 200; y += 1) {
      for (let x = 0; x < 320; x += 1) {
        if (r.coverage[y * 320 + x]) { promptRows += 1; break; }
      }
    }
    out.promptRowsDrawn = promptRows;
    m.binding = "";

    // The cursor blinks on its own clock, because the world's has stopped.
    const blink = mod.makeMenu();
    blink.active = true;
    for (let i = 0; i < mod.SKULL_BLINK_TICS; i += 1) mod.tickMenu(blink);
    out.skullFlipped = blink.skull;
    const still = mod.makeMenu();
    for (let i = 0; i < mod.SKULL_BLINK_TICS * 3; i += 1) mod.tickMenu(still);
    out.closedSkullHeld = still.skull;
  }

  /* ---- the restart's renderer ---------------------------------------------------------------- */

  {
    /* `retargetRenderer` against a renderer built fresh on the same level, drawn from the same
     * spot. The reading is the PICTURE: a retarget that forgot the thing table draws a room with no
     * sprites in it, which is a plausible frame and a different one. */
    const a = mod.makeRenderer(wad, lvl);
    const other = mod.readLevel(wad, "E1M2");
    const whoA = mod.spawnPlayer(other);
    mod.retargetRenderer(a, other);
    const view = {
      x: whoA.x, y: whoA.y, angle: whoA.angle, z: whoA.z + mod.VIEW_HEIGHT,
      player: null, missiles: [], splats: [], mobjs: [], drops: [],
    };
    const got = mod.renderFrame(a, view);
    const b = mod.makeRenderer(wad, other);
    const want = mod.renderFrame(b, view);
    out.retargetWalls = `${got.wallPixels} of ${want.wallPixels}`;
    out.retargetSprites = `${got.sprites} of ${want.sprites}`;
    out.retargetPlanes = `${got.planePixels} of ${want.planePixels}`;
  }

  return out;
}

/* ---- §2 the driven half: `run(env)` over a scripted keyboard ---------------------------------
 *
 * The pause is not readable from the menu, so it is driven. The double is the smallest thing
 * `doom` runs on: an in-memory filesystem holding the WAD and a home directory, a window that hands
 * back the scripted events, and data objects that only count. It is NOT a kernel -- `bench/m33-fb`
 * has one and this needs none, because nothing here is measuring the syscall channel.
 */

const HOME = "/home/nchafy";

function makeEnv(mod, script, argv, carried) {
  /** The files: the WAD on disk, the home directory, and whatever the run writes. `carried` is a
   *  volume a previous run left behind, which is the only way the config clause can be about
   *  anything: two runs over two fresh filesystems cannot tell a written file from a lost one. */
  const files = carried || new Map([[mod.WAD_PATH, raw]]);
  const dirs = new Set([HOME, `${HOME}/.config`]);
  const open = [];
  const stdout = [];
  const stderr = [];

  const fsFacade = {
    open: (p, flags) => {
      if ((flags & 3) === O_RDONLY) {
        if (!files.has(p)) return -E.ENOENT;
        open.push({ path: p, at: 0, write: false });
        return open.length + 2;
      }
      if (!dirs.has(path.posix.dirname(p))) return -E.ENOENT;
      files.set(p, new Uint8Array(0));
      open.push({ path: p, at: 0, write: true });
      return open.length + 2;
    },
    read: (fd, buf, off, len) => {
      const h = open[fd - 3];
      const src = files.get(h.path);
      const n = Math.min(len, src.length - h.at);
      buf.set(src.subarray(h.at, h.at + n), off);
      h.at += n;
      return n;
    },
    write: (fd, bytes) => {
      const h = open[fd - 3];
      const was = files.get(h.path);
      const next = new Uint8Array(was.length + bytes.length);
      next.set(was, 0);
      next.set(bytes, was.length);
      files.set(h.path, next);
      return bytes.length;
    },
    close: (fd) => { open[fd - 3] = { path: "", at: 0, write: false }; return 0; },
    fsync: () => 0,
    stat: (p) => {
      if (dirs.has(p)) return { mode: S_IFDIR | 0o755, size: 0 };
      if (files.has(p)) return { mode: S_IFREG | 0o644, size: files.get(p).length };
      return -E.ENOENT;
    },
  };

  /** The scripted keyboard: one batch of events per `win.read`, then nothing. */
  let batch = 0;
  const frames = [];
  const env = {
    write: (fd, bytes) => {
      (fd === 2 ? stderr : stdout).push(std.text(bytes));
      return bytes.length;
    },
    fs: fsFacade,
    proc: { nanosleep: async () => 0, envGet: () => null },
    tty: { poll: (set) => ({ nready: 1, fds: [{ fd: set[0].fd, revents: POLLIN }] }) },
    win: {
      create: () => ({ fd: 100, id: 1 }),
      surface: () => 0,
      read: () => (batch < script.length ? script[batch++] : []),
      draw: () => 0,
      destroy: () => 0,
    },
    data: { create: () => ({ fd: 200 + frames.length }), set: () => 0, get: () => 0 },
    std,
    pid: 7,
    argv: ["doom", ...argv],
    envp: {},
  };
  return { env, files, stdout, stderr };
}

/**
 * One run, with a per-frame sample taken through the WAD the program itself read.
 *
 * The sample is a MONSTER's position and the world's tic, read off the live world. Those are the
 * two figures a pause has to freeze and a drawn frame does not, so a port that merely stopped
 * rendering reads identically on frames, pixels and syscalls, and differently here.
 */
async function driveRun(mod, script, argv, carried) {
  const { env, files, stdout, stderr } = makeEnv(mod, script, argv, carried);
  const account = await mod.run(env);
  return { account, files, out: stdout.join(""), err: stderr.join("") };
}

/** How many Downs reach the Mouse row from the top of the controls page. Derived from the table
 *  rather than counted by hand: a row added above it would silently point the script at the wrong
 *  one, and the clause would then be asserting whatever that row does. */
function mainModRows() {
  return CONTROL_ROWS_BEFORE_MOUSE;
}

/** Keys spread one per frame, so the responder sees them in the order a reader pressed them. */
const perFrame = (...evs) => evs.map((e) => (e === null ? [] : [e]));

async function drivenOf(mod) {
  const FIRE = fireKeyOf(mod);
  const out = {};

  /* ---- the pause ----------------------------------------------------------------------------
   *
   * Ten frames with nothing pressed, then Escape, then ten more. `tics` is `leveltime`: it must
   * stop dead, and `frames` must not. */
  {
    const script = [...perFrame(null, null, null, null, null, null, null, null, null, null,
      ESC()), ...Array.from({ length: 12 }, () => [])];
    const r = await driveRun(mod, script, ["-n", "22", "-f", "0"]);
    out.pauseFrames = r.account.frames;
    out.pausedFrames = r.account.pausedFrames;
    out.pauseTics = r.account.tics;
    out.pauseOpens = r.account.menuOpens;
    // THE READING: a paused frame is drawn and does not tic. `tics` below `frames` by about the
    // number of paused frames is the shape; equal counts is a menu that pauses nothing.
    out.ticsBelowFrames = r.account.frames - r.account.tics;
    out.menuPixels = r.account.menuPixels > 0 ? 1 : 0;
    out.pauseKeysTaken = r.account.menuKeys;
    out.exit = r.account.exit;
  }

  /* ---- the restart ---------------------------------------------------------------------------
   *
   * Walk forward for a while, then Escape, Enter, Enter: New Game at the skill the cursor is on.
   * The reading is the PLAYER's position back at the map's own start, with the window never
   * recreated -- which is the whole of "without exiting". */
  {
    const walk = Array.from({ length: 30 }, () => [symEv(WKEY_UP)]);
    const script = [...walk, [ESC()], [ENTER()], [ENTER()],
      ...Array.from({ length: 6 }, () => [])];
    const r = await driveRun(mod, script, ["-n", "42", "-f", "0"]);
    out.restarts = r.account.restarts;
    out.backAtStart = r.account.camX === r.account.startX
      && r.account.camY === r.account.startY ? 1 : 0;
    out.restartMovedFirst = r.account.moves > 0 ? 1 : 0;
    // A restart leaves the game RUNNING, not paused: the menu closed itself behind it.
    out.ranAfterRestart = r.account.frames > 36 ? 1 : 0;
    out.restartExit = r.account.exit;
    out.restartSkill = r.account.skill;
  }

  /* ---- the hold, dropped ----------------------------------------------------------------------
   *
   * The defect this is about: hold a direction, open the menu, and the RELEASE arrives while the
   * menu is swallowing keys. `down` is cleared by nothing else, so without `dropHolds` the
   * direction stays held for ever.
   *
   * AND THE PAUSE HIDES IT, which is why the script closes the menu again. A surviving hold
   * thrusts nothing while the world is not ticking, so every figure taken over the paused frames
   * is identical in both worlds; the symptom only appears on the far side of the close, as a player
   * who walks with no key down. The reading is therefore the distance travelled AFTER it. */
  {
    const walk = Array.from({ length: 10 }, () => [symEv(WKEY_UP)]);
    const script = [...walk, [ESC()], ...Array.from({ length: 10 }, () => []),
      [ESC()], ...Array.from({ length: 20 }, () => [])];
    const r = await driveRun(mod, script, ["-n", "42", "-f", "0"]);
    out.heldThrough = r.account.pausedFrames;
    /* `thrusts` is the tics a held direction accelerated for. Ten presses buy ten of them and the
     * glide after the close buys none, because nothing is held any more. A hold that survived goes
     * on thrusting for every live tic after the close -- about twenty more. */
    out.heldThrusts = r.account.thrusts;
    out.heldExit = r.account.exit;
  }

  /* ---- the mouse, which the `took` gate does not cover ----------------------------------------
   *
   * `applyMotion` writes `player.angle` DIRECTLY, outside the tic gate, so a mouse moved over a
   * paused game turns a view the world has stopped under -- and the button still set `mouseFire`,
   * so closing the page fired the shot that was queued behind it. The reading is the camera angle
   * across a paused run and the shots fired in it; `pointers` holds, because the events still
   * ARRIVE and are counted. */
  {
    const ptr = (x, y, buttons) => ({ type: WEV_POINTER, a: x, b: y, c: buttons, mods: 0 });
    /* The page is CLOSED again before the run ends, and that is not padding: `fireHeld` is inside
     * the tic gate, so a `mouseFire` left set by a click over the paused page fires nothing until
     * the world ticks again. The shot the gate is about lands on the far side of the close, which
     * is the same shape as the held direction two scenarios up. */
    const script = [[ptr(100, 100, 0)], [ptr(140, 100, 0)], [ESC()],
      [ptr(40, 100, 1)], [ptr(300, 100, 1)], [ptr(60, 140, 1)],
      [ESC()], ...Array.from({ length: 8 }, () => [])];
    const r = await driveRun(mod, script, ["-n", "15", "-f", "0"]);
    out.mousePointers = r.account.pointers;
    out.mouseTurnsSeen = r.account.mouseTurns;
    out.mouseAngleAfter = r.account.camAng;
    out.mouseShots = r.account.fires;
  }

  /* ---- the mouse, as a setting rather than a key --------------------------------------------
   *
   * `use_mouse` is `m_misc.c`'s own row and a reader asked for it as a toggle. OFF must drop every
   * sample and not merely the turn: a gate on the turn alone leaves the BUTTON firing, so a reader
   * who switched the mouse off because it kept shooting would watch it go on shooting. `pointers`
   * holds in both worlds, because the events still arrive and are still counted. */
  {
    const ptr = (x, y, buttons) => ({ type: WEV_POINTER, a: x, b: y, c: buttons, mods: 0 });
    // Escape, Options is not where it lives -- Controls, then down to the Mouse row, then Enter.
    const toMouse = [[ESC()], [keyEv("c")], [ENTER()]];
    const downs = Array.from({ length: mainModRows() }, () => [symEv(WKEY_DOWN)]);
    const script = [...toMouse, ...downs, [ENTER()], [ESC()],
      [ptr(100, 100, 0)], [ptr(200, 100, 1)], [ptr(60, 140, 1)],
      ...Array.from({ length: 8 }, () => [])];
    const r = await driveRun(mod, script, ["-n", "30", "-f", "0"]);
    out.mouseOffSetting = r.account.mouse;
    out.mouseOffPointers = r.account.pointers;
    out.mouseOffTurns = r.account.mouseTurns;
    out.mouseOffShots = r.account.fires;
    out.mouseOffWrote = r.account.configWrote;
  }

  /* ---- the counters a restart would have thrown away ------------------------------------------
   *
   * `world.stats` is read AT EXIT and a restart installs a fresh world, so a run that fought and
   * then restarted reported a zero for every figure the fight produced. Read as `monstersWoke`
   * over a run that wakes the level and then restarts it: the reading is a count that SURVIVES. */
  {
    const fire = Array.from({ length: 24 }, () => [keyEv(FIRE)]);
    const script = [...fire, [ESC()], [ENTER()], [ENTER()],
      ...Array.from({ length: 6 }, () => [])];
    const r = await driveRun(mod, script, ["-n", "40", "-f", "0", "-k", "4"]);
    out.bankedRestarts = r.account.restarts;
    out.bankedShots = r.account.shots > 0 ? 1 : 0;
    out.bankedWoke = r.account.monstersWoke > 0 ? 1 : 0;
  }

  /* ---- the config ------------------------------------------------------------------------------
   *
   * Rebind `fire` through the page, quit, and read the file back. A rebind that does not survive
   * the process is a control that looks live. */
  {
    const script = [[ESC()], [keyEv("c")], [ENTER()],          // main -> Controls
      ...Array.from({ length: 7 }, () => [symEv(WKEY_DOWN)]),   // down to Fire
      [ENTER()], [keyEv("z")],                                  // bind it to z
      [ESC()], [keyEv("x")],                                    // close, quit
    ];
    const r = await driveRun(mod, script, ["-n", "40", "-f", "0"]);
    const at = `${HOME}/.config/doom.cfg`;
    const text = r.files.has(at) ? std.text(r.files.get(at)) : "";
    out.cfgWrote = r.account.configWrote;
    out.cfgRebinds = r.account.rebinds;
    out.cfgFireRow = (text.split("\n").find((l) => l.startsWith("key_fire")) || "").trim();
    out.cfgHasSens = text.includes(`mouse_sensitivity ${r.account.mouseSens}`) ? 1 : 0;
    /* THE FIGURES THAT SAY THE MENU CLAIMED ITS KEYS. This script presses seven Downs, a `c`, a
     * `z` and an `x` while the page is up, and all four are BOUND -- Down is back, `x` is quit.
     * A responder that answers without claiming lets every one of them through, so the player walks
     * backwards through the rebind and the run quits on the `x` that was meant to close the page.
     * `moves` is zero in the shipped world because no direction key ever reached the game. */
    out.cfgMoves = r.account.moves;
    out.cfgWhy = r.account.why;
    // ...and the next run READS it OFF THE SAME VOLUME: the whole point of writing it.
    const second = await driveRun(mod, [[]], ["-n", "1", "-f", "0"], r.files);
    out.cfgSecondRunRead = second.account.configRead;
    out.cfgSecondRunFire = second.account.configWhy === ""
      ? (second.out.includes("fire Z") ? 1 : 0) : 0;
  }

  /* ---- Quit Game, which must not report the quit KEY -------------------------------------- */
  {
    const script = [[ESC()], [keyEv("q")], [ENTER()], ...Array.from({ length: 4 }, () => [])];
    const r = await driveRun(mod, script, ["-n", "20", "-f", "0"]);
    out.menuQuitWhy = r.account.why;
    out.menuQuitFrames = r.account.frames;
  }

  /* ---- what the run says it is --------------------------------------------------------------
   *
   * The startup line names the keys from the LIVE table. A line that spelled `w` for a session
   * where forward is on `i` is the live-looking control this repository's rules forbid. */
  {
    const r = await driveRun(mod, [[]], ["-n", "1", "-f", "0"]);
    out.saysEscape = r.out.includes("escape for the menu") ? 1 : 0;
    out.saysForwardKeys = r.out.includes("move forward UP/W") ? 1 : 0;
    out.saysMenuCounts = r.out.includes("the menu opened 0 time(s)") ? 1 : 0;
  }

  /* ---- the sensitivity flag, which now has a range ------------------------------------------- */
  {
    const r = await driveRun(mod, [[]], ["-n", "1", "-f", "0", "-M", "99999"]);
    out.sensRefused = r.account.exit;
    out.sensSaidRange = r.err.includes(`wants 0 to ${mod.MOUSE_SENS_MAX}`) ? 1 : 0;
  }

  return out;
}

/* ---- the controls ---------------------------------------------------------------------------- */

const BREAKS = {
  "menu-lets-keys-through": {
    why: "the responder answers and does not CLAIM the key, so the game hears it too -- which is "
      + "Escape opening the menu while `w` both walks the cursor and the player",
    find: "              continue;\n            }\n            const outcome = handleKey("
      + "world, player, holds, ev, account, binds);",
    with: "            }\n            const outcome = handleKey("
      + "world, player, holds, ev, account, binds);",
    /* `cfgWhy` was in this list and does NOT move: the script's `x` arrives after the page is
     * closed, so it quits in both worlds. `cfgMoves` is the one reading that separates them. */
    mustMove: ["cfgMoves"],
    mustHold: ["pauseTics", "menuPixels", "pauseOpens", "pausedFrames"],
  },
  "menu-never-pauses": {
    why: "the menu opens and the world goes on ticking under it, which is vanilla's own behaviour "
      + "and the one this port refuses: a rebind prompt swallows the next key",
    find: "                paused = true;\n                dropHolds();",
    with: "                dropHolds();",
    mustMove: ["pausedFrames", "pauseTics", "ticsBelowFrames", "heldThrough"],
    mustHold: ["pauseFrames", "menuPixels", "pauseOpens", "pauseKeysTaken"],
  },
  "mouse-off-still-fires": {
    why: "`use_mouse` off gates the turn and not the sample, so the button goes on firing -- a "
      + "reader who switched the mouse off BECAUSE it kept shooting watches it keep shooting, and "
      + "every other mouse figure reads the same in both worlds",
    find: "              if (menu.active || !settings.mouse) {",
    with: "              if (menu.active) {",
    mustMove: ["mouseOffTurns", "mouseOffShots"],
    mustHold: ["mouseOffSetting", "mouseOffPointers", "mouseOffWrote", "mousePointers"],
  },
  "mouse-reaches-a-paused-game": {
    why: "pointer motion is not gated on the open page, so a mouse turns a view the world has "
      + "stopped under and its button fires the shot the moment the page closes -- which the key "
      + "path's `took` says nothing about, `applyMotion` writing `player.angle` directly",
    find: "              if (menu.active || !settings.mouse) {",
    with: "              if (false) {",
    mustMove: ["mouseTurnsSeen", "mouseAngleAfter", "mouseShots"],
    mustHold: ["mousePointers", "pauseTics", "pausedFrames"],
  },
  "restart-forgets-the-fight": {
    why: "the fight's counters are read off `world.stats` at exit and a restart installs a fresh "
      + "world, so a run that fought and then restarted reports a zero for every figure the fight "
      + "produced -- with the run itself identical in every other respect",
    find: "    bank();\n    skill = want;",
    with: "    skill = want;",
    mustMove: ["bankedShots", "bankedWoke"],
    mustHold: ["bankedRestarts", "backAtStart", "restarts"],
  },
  "backspace-closes-without-saying-so": {
    why: "backspace on the main page shuts the menu and does not report the close, and the loop "
      + "clears `paused` on nothing else -- so the world stays stopped with the menu gone and "
      + "every "
      + "key falls through to a game that cannot tic",
    find: "    if (menu.prev) { m.at = menu.prev; return { took: true }; }\n"
      + "    clearMenus(m);\n    return { took: true, closed: true };",
    with: "    if (menu.prev) m.at = menu.prev; else clearMenus(m);\n    return { took: true };",
    mustMove: ["backFromMainSaidClosed"],
    mustHold: ["backFromMainClosed", "backspaceWentTo", "stillOpenAfterBack", "escapeCloses"],
  },
  "a-modifier-row-takes-a-letter": {
    why: "the two spellings are allowed to mix, so `run` lands on a letter -- and `thrustHeld` "
      + "then "
      + "asks the `mods` word for a bit no letter sets, leaving a run key the page shows and the "
      + "player cannot run with",
    find: "    const why = bindRefusal(ctx.binds, action, token);\n"
      + "    if (why) return { took: true, said: why, force: true };",
    with: "    const why = \"\";\n    if (why) return { took: true, said: why, force: true };",
    /* `runRefusalForced` is in `mustHold`: `force` is set on the SUCCESS return too, so the flag
     * is 1 whether the key was refused or taken -- which is the point, a reader with the messages
     * off needing to be told either way. */
    mustMove: ["runRefusedLetter", "runRefusalSaid", "runKept"],
    mustHold: ["runRefusalForced", "tabTaken", "useIsTab", "digitTaken", "quitKeyTaken",
      "resetMatchesDefaults"],
  },
  "run-is-read-at-the-press": {
    why: "run is taken from the flag recorded when the DIRECTION was pressed, which is all a "
      + "modifier can give -- so a reader who starts walking and then holds a rebound run key "
      + "never speeds up, `G_BuildTiccmd` reading `gamekeydown[key_speed]` every tic",
    find: "    applyAction(world, player, action, run || running);",
    with: "    applyAction(world, player, action, run);",
    mustMove: ["runMomRatio"],
    mustHold: ["walkMom", "runAsKeyNames", "runKeyAfterHold", "runByMod"],
  },
  "weapon-digits-are-a-second-table": {
    why: "the digits are tested before the bind table again, so a rebound slot answers the "
      + "character it used to be -- the page showing one binding and the gun selecting another",
    find: "    if (keys.includes(token) && !isModToken(token)) return action;",
    with: "    if (keys.includes(token) && !isModToken(token)) return action;\n"
      + "    if (/^[1-7]$/.test(token)) return `weapon${token}`;",
    /* `reboundNamesRow` CANNOT MOVE and is in `mustHold`: the mutation adds the digit test after
     * the table walk, so `v` still resolves from the row. What moves is the OLD key -- `3` names
     * `weapon3` again when the row no longer holds it, which is the binding a reader cannot use. */
    mustMove: ["oldDigitNamesNothing"],
    mustHold: ["oldDigitIsNothing", "reboundNamesRow", "digitNamesRow", "digitIsSlot",
      "reboundIsSlot", "weaponRows"],
  },
  "the-config-cannot-read-what-it-wrote": {
    why: "`validToken` does not carry the modifier tokens the writer puts in `key_speed`, so every "
      + "run reports a config it could not read and the two rows fall back to their defaults -- a "
      + "format whose parse is not its inverse",
    find: "  if (isModToken(token)) return true;",
    with: "  if (isModToken(token)) return false;",
    /* `clashNamed` holds: both rows of that file are refused either way -- one for a token this
     * mutation makes invalid, one for the mismatch -- and a `why` that names them is the same
     * `why` in both worlds. */
    mustMove: ["roundTripClean", "cfgSecondRunFire"],
    mustHold: ["clashNamed", "roundTripsBinds", "roundTripsSens", "rowsWritten",
      "clashKeptFire"],
  },
  "the-message-flag-outlives-its-message": {
    why: "`showMessages` is consulted without the forced flag, so the notice that says the "
      + "messages are off is the one notice that cannot be shown -- and a rebind's confirmation, "
      + "which is the only feedback a key press into the controls page has, goes with it",
    find: "  return (messages || forced) ? said : \"\";",
    with: "  return messages ? said : \"\";",
    mustMove: ["msgForced"],
    mustHold: ["msgShown", "msgSuppressed", "msgExpired", "msgDead"],
  },
  "enter-on-a-slider-passes-the-row": {
    why: "`choose` hands the item index to a slider's routine where `M_Responder` passes a literal "
      + "1, which works only while the slider happens to be row 1 of its page and silently "
      + "DECREMENTS the moment a row is added above it",
    find: "    return item.act(ctx, item.status === ITEM_ARROWS ? 1 : m.on[m.at]);",
    with: "    return item.act(ctx, m.on[m.at]);",
    /* `enterOnSliderStep` CANNOT MOVE and is in `mustHold` for that reason: Mouse Sensitivity is
     * row 1 of its page, so the index and the literal agree there. `sliderChoice` drives `choose`
     * over a synthetic arrows row at index 0, which is the only reading that separates them. */
    mustMove: ["sliderChoice"],
    mustHold: ["enterOnSliderStep", "sliderUp", "sliderDown", "messagesOff"],
  },
  "no-dim-behind-the-page": {
    why: "the page is drawn over the live view at full brightness, so every glyph is in the right "
      + "place and nobody can read it -- `drawMenu` returns the same pixel count in both worlds, "
      + "which is why the reading is a luminance and not a count",
    find: "  for (let i = 0; i < W * ST_Y; i += 1) r.frame[i] = cmap[base + r.frame[i]];",
    with: "  for (let i = 0; i < 0; i += 1) r.frame[i] = cmap[base + r.frame[i]];",
    mustMove: ["dimSeparation"],
    mustHold: ["litSeparation", "inkLum", "mainPixels", "controlPixels", "keyColumnPixels"],
  },
  "rebind-does-not-steal": {
    why: "the new key is added and the old one keeps answering, so the page shows a binding the "
      + "reader cannot use and `actionFor` returns whichever row it reaches first",
    /* `if (false)` and not `if (at < 0)`, which was this control's first form and broke TWO things:
     * `splice(-1, 1)` drops the last key of every OTHER action, so the config clauses moved as well
     * and the control proved neither. A control that breaks two things proves neither. */
    find: "    const at = binds[other].indexOf(token);\n    if (at >= 0) binds[other]"
      + ".splice(at, 1);",
    with: "    const at = binds[other].indexOf(token);\n    if (at >= 0 && false) binds[other]"
      + ".splice(at, 1);",
    /* `wIsNothing` was in this list and does NOT move: a rebind REPLACES the row, so `w` stops
     * naming anything whether or not the key is stolen from elsewhere. The steal is only about
     * keys another action still holds, so `iAfterSteal` is the reading -- in the broken world
     * two rows claim `i` and `actionFor` answers whichever `Object.entries` reaches first. */
    mustMove: ["stolenFromForward", "iAfterSteal"],
    mustHold: ["forwardNow", "backNow", "iIsForward", "roundTripClean", "cfgSecondRunFire"],
  },
  "holds-survive-the-menu": {
    why: "opening the menu leaves every held direction down, and `down` is cleared by nothing "
      + "else -- so a player who walks into the pause walks for the rest of the level",
    find: "    for (const a of [...HELD_ACTIONS, ...BUTTON_ACTIONS, ...MODIFIER_ACTIONS]) {",
    with: "    for (const a of []) {",
    /* `backAtStart` is the second half and the louder one: `restartAt` drops the holds too, so
     * a restart under this control leaves the player walking away from the start the moment the
     * new level loads -- which reads as a restart that put them somewhere else. */
    mustMove: ["heldThrusts", "backAtStart"],
    mustHold: ["pausedFrames", "pauseTics", "menuPixels"],
  },
  "no-key-column": {
    why: "the controls page prints its labels and not the bindings, which answers every clause "
      + "about the cursor and tells the reader nothing",
    find: "      drawn += writeText(r, menu.keyX, y, ctx.binds[item.bind]"
      + ".map(keyLabel).join(\"  \"));",
    with: "      drawn += 0 * writeText(r, menu.keyX, y, \"\");",
    mustMove: ["keyColumnPixels", "controlPixels"],
    mustHold: ["mainPixels", "forwardNow", "controlRows"],
  },
  "width-disagrees-with-the-pen": {
    why: "`M_StringWidth` counts an unknown character as nothing where `M_WriteText` advances 4, "
      + "so every centred heading sits off centre by a space per space",
    find: "    w += g ? g.w : HU_BLANK_ADVANCE;",
    with: "    w += g ? g.w : 0;",
    mustMove: ["widthSaid", "spaceAdvance"],
    mustHold: ["widthDrew", "glyphs", "fontHeight"],
  },
  "retarget-keeps-the-old-things": {
    why: "a restart points the renderer at the new level and leaves the THING table addressing the "
      + "old one, which draws the new room with the old level's sprites in it",
    find: "  r.thingsBySector = placeThings(level);",
    with: "  r.thingsBySector = r.thingsBySector;",
    mustMove: ["retargetSprites"],
    mustHold: ["retargetWalls", "retargetPlanes"],
  },
};

/* ---- the run --------------------------------------------------------------------------------- */

const mainMod = await import("../../src/bin/doom.mjs");
const BASE = { ...readingsOf(mainMod), ...(await drivenOf(mainMod)) };

if (process.argv.includes("--controls")) {
  for (const [tag, b] of Object.entries(BREAKS)) {
    console.log(`${tag}\n     ${b.why}\n     must move: ${b.mustMove.join(", ")}`);
  }
  process.exit(0);
}

const tagAt = process.argv.indexOf("--control");
if (tagAt >= 0) {
  const tag = process.argv[tagAt + 1];
  const b = BREAKS[tag];
  if (!b) {
    console.log(`FAIL  unknown control ${JSON.stringify(tag)}; `
      + `have ${Object.keys(BREAKS).join(", ")}`);
    process.exit(2);
  }
  const text = fs.readFileSync(SRC, "utf8");
  const hits = text.split(b.find).length - 1;
  if (hits !== 1) {
    console.log(`FAIL  ${tag}'s needle matched ${hits} times in src/bin/doom.mjs, not once`);
    console.log(`       ${JSON.stringify(b.find)}`);
    process.exit(4);
  }
  const at = path.join(path.dirname(new URL(import.meta.url).pathname), `patched-mn-${tag}.mjs`);
  fs.writeFileSync(at, text.replace(b.find, b.with));
  let got;
  try {
    const patched = await import(`${at}?${Date.now()}`);
    got = { ...readingsOf(patched), ...(await drivenOf(patched)) };
  } finally {
    fs.unlinkSync(at);
  }

  const moved = Object.keys(BASE).filter((k) => BASE[k] !== got[k]);
  const held = Object.keys(BASE).filter((k) => !moved.includes(k));
  console.log(`\n--control ${tag}: ${b.why}`);
  for (const k of moved) console.log(`     moved  ${k}: ${BASE[k]} -> ${got[k]}`);
  const missed = b.mustMove.filter((k) => !moved.includes(k));
  const strayed = b.mustHold.filter((k) => !held.includes(k));
  console.log("");
  if (missed.length) {
    console.log(`FAIL  ${tag} did not move ${missed.join(", ")}, so those clauses prove nothing`);
  }
  if (strayed.length) {
    console.log(`FAIL  ${tag} also moved ${strayed.join(", ")}, which it declared it would not`);
  }
  if (!missed.length && !strayed.length) {
    console.log(`PASS  ${tag} moved exactly what it declared: ${b.mustMove.join(", ")}`);
  }
  process.exit(missed.length || strayed.length ? 4 : 0);
}

/* ---- the clauses ----------------------------------------------------------------------------- */

console.log(`m37-doom/menu: ${path.relative(REPO, WAD)}, ${raw.length} B\n`);

ok("every hu_font glyph the menu writes with is in the shipped WAD",
  BASE.glyphs === mainMod.HU_FONTSIZE, { glyphs: BASE.glyphs, want: mainMod.HU_FONTSIZE });
ok("the font is seven rows, read off a glyph and not stated", BASE.fontHeight === 7,
  { h: BASE.fontHeight });
ok("M_StringWidth agrees with what M_WriteText advanced, glyph for glyph",
  BASE.widthSaid === BASE.widthDrew, { said: BASE.widthSaid, drew: BASE.widthDrew });
ok("a space has no glyph and still advances four", BASE.spaceAdvance === 4,
  { advance: BASE.spaceAdvance });
ok("lower case is upper-cased rather than dropped", BASE.caseFolds === 1, BASE.caseFolds);

ok("a closed menu lets a letter through to the game", BASE.closedIgnoresLetters === 0,
  BASE.closedIgnoresLetters);
ok("escape opens the menu and is taken", BASE.escapeOpens === 1 && BASE.escapeTaken === 1
  && BASE.openIsActive === 1, BASE);
ok("an open menu swallows every key", BASE.openTakesLetters === 1, BASE.openTakesLetters);
ok("the cursor never lands on a spacer row", BASE.cursorLandedOnSkip === 0 && BASE.controlSkips > 0,
  { landed: BASE.cursorLandedOnSkip, spacers: BASE.controlSkips });
ok("...and wraps back to the first row", BASE.cursorWrapped === 1, BASE.cursorWrapped);
ok("the cursor stops on every row the page can act on: eleven bindings, the mouse, the weapon "
  + "page and the reset",
  BASE.cursorStops === mainMod.CONTROL_PAGE_ROWS.length + 3,
  { stops: BASE.cursorStops, want: mainMod.CONTROL_PAGE_ROWS.length + 3 });
ok("backspace goes back a page and does not close", BASE.backspaceWentTo === "main"
  && BASE.stillOpenAfterBack === 1, BASE.backspaceWentTo);
ok("backspace with no page behind it closes, and REPORTS the close",
  BASE.backFromMainClosed === 1 && BASE.backFromMainSaidClosed === 1,
  { closed: BASE.backFromMainClosed, said: BASE.backFromMainSaidClosed });
ok("escape closes from any page", BASE.escapeCloses === 1, BASE.escapeCloses);

ok("New Game opens the skill page rather than restarting on the spot",
  BASE.newGameWentTo === "skill" && BASE.newGameRestarted === 0, BASE.newGameWentTo);
ok("choosing a skill asks for a restart at that skill", BASE.skillChosen === 2,
  { chose: BASE.skillChosen });
ok("all five of Doom's skills are offered", BASE.skillCount === 5, BASE.skillCount);

ok("Messages toggles, and says so even when it has just turned itself off",
  BASE.messagesOff === 0 && BASE.offNoticeForced === 1 && BASE.messagesBack === 1, BASE);
ok("the arrows move the slider one step each way", BASE.sliderUp === 27 && BASE.sliderDown === 25,
  { up: BASE.sliderUp, down: BASE.sliderDown });
ok("...and reach a routine only on a slider row", BASE.arrowOnActRowDidNothing === 1,
  BASE.arrowOnActRowDidNothing);
ok("both ends of the sensitivity clamp", BASE.clampLow === 0 && BASE.clampHigh === 1, BASE);
ok("and the dot stays on the thermo at both", BASE.dotAtZero === 0
  && BASE.dotAtMax === mainMod.THERM_WIDTH - 1, { low: BASE.dotAtZero, high: BASE.dotAtMax });

ok("Enter on a binding opens the prompt, and the next key closes it",
  BASE.promptUp === 1 && BASE.promptGone === 1 && BASE.rebound === 1, BASE);
ok("the new key names the action", BASE.iIsForward === "forward" && BASE.iIntent === "forward",
  { was: BASE.iIsForward });
ok("...and every key it replaced names NOTHING", BASE.wIsNothing === 1 && BASE.upIsNothing === 1
  && BASE.forwardNow === "i", { forward: BASE.forwardNow });
ok("a key bound to a second action is taken off the first, so one key names one action",
  BASE.stolenFromForward === 0 && BASE.backNow === "i" && BASE.iAfterSteal === "back",
  { forwardLeft: BASE.stolenFromForward, back: BASE.backNow, names: BASE.iAfterSteal });
ok("escape cancels a prompt, binds nothing and leaves the page up",
  BASE.cancelKeptBinding === 1 && BASE.cancelClosedPrompt === 1 && BASE.cancelLeftMenuOpen === 1,
  BASE);
ok("reset puts every binding back, the stolen ones included",
  BASE.resetMatchesDefaults === 1 && BASE.resetSaid === 1, BASE.resetMatchesDefaults);
ok("every row is a reader's: Tab, a weapon digit and the quit key are all TAKEN, not refused",
  BASE.tabTaken === 1 && BASE.useIsTab === "TAB"
  && BASE.digitTaken === 1 && BASE.useIsDigit === "1"
  && BASE.quitKeyTaken === 1 && BASE.fireIsX === "x", BASE);
ok("...and the row a key was taken from is left EMPTY rather than quietly keeping it",
  BASE.weapon1Emptied === 0 && BASE.quitEmptied === 0,
  { weapon1: BASE.weapon1Emptied, quit: BASE.quitEmptied });
ok("the two refusals left are the two that cannot work: a modifier row needs a modifier",
  BASE.runRefusedLetter === 1 && BASE.runKept === "SHIFT"
  && BASE.keyRowRefusesMod === 1 && BASE.modRowTakesMod === 1
  && BASE.runRefusalSaid.includes("modifier"), BASE);
ok("...and that refusal is forced, so it is said with the messages off",
  BASE.runRefusalForced === 1, BASE.runRefusalForced);

ok("run and strafe read off the mods word by default, and only their own bit",
  BASE.runByMod === 1 && BASE.runNotByOther === 0 && BASE.strafeByMod === 1, BASE);
ok("the arrows cycle the four modifiers, wrap, and the new one reads",
  BASE.runCycledTo === "CTRL" && BASE.runCycledReads === 1
  && BASE.runCycledBack === "SHIFT" && BASE.runWrapped === "META", BASE);
ok("bound to a key instead, run is an ordinary held row and the mods word no longer answers it",
  BASE.runAsKeyNames === "run" && BASE.runAsKeyNotMod === 0
  && BASE.runKeyBeforeHold === 0 && BASE.runKeyAfterHold === 1
  && BASE.runKeyAfterRelease === 0, BASE);
ok("...and it is sampled LIVE, so a direction pressed before it still speeds up",
  BASE.runMomRatio === 200, { ratio: BASE.runMomRatio, walk: BASE.walkMom });

ok("the seven weapon rows are the one table actionFor and weaponSlotFor read",
  BASE.weaponRows === 7 && BASE.digitNamesRow === "weapon3" && BASE.digitIsSlot === 3, BASE);
ok("...so a rebound digit selects the slot its ROW names, and the old key names nothing at all",
  BASE.reboundNamesRow === "weapon3" && BASE.reboundIsSlot === 3
  && BASE.oldDigitIsNothing === 0 && BASE.oldDigitNamesNothing === "", BASE);
ok("enter on a slider row steps it UP, as `routine(1)` does, whatever row it is",
  BASE.enterOnSliderStep === 1 && BASE.sliderChoice === 1,
  { step: BASE.enterOnSliderStep, choice: BASE.sliderChoice });
ok("a message is shown, suppressed, forced and expired by one expression",
  BASE.msgShown === "picked up a clip." && BASE.msgSuppressed === ""
  && BASE.msgForced === "Messages OFF" && BASE.msgExpired === ""
  && BASE.msgDead === mainMod.DEAD_MESSAGE, BASE);
ok("a key going UP is swallowed and binds nothing",
  BASE.releaseTaken === 1 && BASE.releaseBoundNothing === 1, BASE);

ok("a keysym and a character are one namespace",
  BASE.tokenUp === "UP" && BASE.tokenSpace === "SPACE"
  && BASE.tokenTab === "TAB" && BASE.tokenComma === ",", BASE);
ok("a shifted letter is the same key", BASE.tokenShifted === "w", BASE.tokenShifted);
ok("a key with no spelling is empty rather than some character",
  BASE.tokenF1 === "" && BASE.tokenPointer === "", BASE);
ok("a label reads as the key", BASE.labelUp === "UP" && BASE.labelLetter === "W", BASE);

ok("the config round-trips every binding and all three settings",
  BASE.roundTripsBinds === 1 && BASE.roundTripsSens === 31 && BASE.roundTripsMessages === 0
  && BASE.roundTripsMouse === 0 && BASE.roundTripClean === 1, BASE);
ok("it writes one row per bindable action plus the three settings",
  BASE.rowsWritten === mainMod.BINDABLE.length + 3,
  { wrote: BASE.rowsWritten, want: mainMod.BINDABLE.length + 3 });
ok("a row that does not parse is named and the default kept",
  BASE.badNamed === 1 && BASE.badKeptDefaults === 1, BASE);
ok("an action a file left with no key is named rather than filled in",
  BASE.emptyRowNamed === 1 && BASE.emptyRowKept === 0, BASE);
ok("an upper-case token is refused, not read as a key that can never match",
  BASE.upperTokenRefused === 1, BASE.upperTokenRefused);
ok("a file putting a modifier on a key row, or a key on a modifier row, is refused whole by name",
  BASE.clashNamed === 1 && BASE.clashKeptFire === BASE.fireDefault
  && BASE.clashKeptRun === "SHIFT", BASE);

ok("a closed menu draws nothing at all", BASE.closedDrawsNothing === 0, BASE.closedDrawsNothing);
ok("the main page draws, title and all", BASE.mainPixels > 1000, BASE.mainPixels);
ok("the cursor straddles the row it points at", BASE.skullFound === 1
  && BASE.skullStraddlesRow === 1, BASE);
ok("...and moves one line height per row", BASE.skullMovedBy === 2 * mainMod.LINEHEIGHT,
  BASE.skullMovedBy);
ok("every page's last row clears the status bar, the weapons' own page included",
  BASE.controlFitsAboveBar === 1 && BASE.pagesBelowBar === "" && BASE.weaponRowsOnPage === 7,
  { bottom: BASE.controlBottom, bar: mainMod.ST_Y, over: BASE.pagesBelowBar });
ok("the key column is drawn, which is what the page is for", BASE.keyColumnPixels > 200,
  BASE.keyColumnPixels);
ok("the page can be READ: the dim puts the font clearly above what is behind it",
  BASE.dimSeparation >= 400 && BASE.litSeparation < 150,
  { ink: BASE.inkLum, litX100: BASE.litSeparation, dimX100: BASE.dimSeparation });
ok("a prompt replaces the page rather than sitting over it",
  BASE.promptPixels > 0 && BASE.promptRowsDrawn <= 2 * BASE.fontHeight,
  { pixels: BASE.promptPixels, rows: BASE.promptRowsDrawn });
ok("the cursor blinks on the menu's own clock, because the world's has stopped",
  BASE.skullFlipped === 1 && BASE.closedSkullHeld === 0, BASE);

ok("a retargeted renderer draws what a fresh one on that level draws",
  BASE.retargetWalls.split(" of ")[0] === BASE.retargetWalls.split(" of ")[1]
  && BASE.retargetSprites.split(" of ")[0] === BASE.retargetSprites.split(" of ")[1]
  && BASE.retargetPlanes.split(" of ")[0] === BASE.retargetPlanes.split(" of ")[1], BASE);

ok("the run drives to the end and exits clean", BASE.exit === 0 && BASE.restartExit === 0
  && BASE.heldExit === 0, BASE);
ok("the menu opened under a real run and was given the key", BASE.pauseOpens === 1
  && BASE.pauseKeysTaken === 1, BASE);
ok("a paused frame is still DRAWN", BASE.pausedFrames > 0 && BASE.menuPixels === 1,
  { paused: BASE.pausedFrames, pixels: BASE.menuPixels });
ok("...and does not tic: leveltime stops where the menu opened",
  BASE.ticsBelowFrames === BASE.pausedFrames && BASE.pausedFrames > 1,
  { frames: BASE.pauseFrames, tics: BASE.pauseTics, paused: BASE.pausedFrames });
ok("New Game puts the player back at the map's own start, in the same window",
  BASE.restarts === 1 && BASE.backAtStart === 1 && BASE.restartMovedFirst === 1, BASE);
ok("...and the game runs on afterwards rather than staying paused",
  BASE.ranAfterRestart === 1, BASE.ranAfterRestart);
ok("the mouse switches OFF, and off means every sample is dropped, button included",
  BASE.mouseOffSetting === 0 && BASE.mouseOffPointers === 3 && BASE.mouseOffTurns === 0
  && BASE.mouseOffShots === 0 && BASE.mouseOffWrote === 1,
  { setting: BASE.mouseOffSetting, pointers: BASE.mouseOffPointers,
    turns: BASE.mouseOffTurns, shots: BASE.mouseOffShots });
ok("a mouse moved over an open page turns nothing and fires nothing, and still arrives",
  BASE.mousePointers === 5 && BASE.mouseTurnsSeen === 1 && BASE.mouseShots === 0,
  { pointers: BASE.mousePointers, turns: BASE.mouseTurnsSeen, shots: BASE.mouseShots });
ok("a restart does not throw away the fight it is restarting from",
  BASE.bankedRestarts === 1 && BASE.bankedShots === 1 && BASE.bankedWoke === 1, BASE);
ok("the bindings survive the process", BASE.cfgWrote === 1 && BASE.cfgRebinds === 1
  && BASE.cfgFireRow === "key_fire z" && BASE.cfgHasSens === 1, BASE);
/* `why` is `keyLabel`'s `X` and not the byte `x`, and it is read off the live table: the account
 * must name what ENDED the run, and Quit Game ends it too -- reporting a key the reader never
 * pressed is an account naming the wrong cause. */
ok("...and nothing the reader typed into the page reached the game",
  BASE.cfgMoves === 0 && BASE.cfgWhy === "X", { moves: BASE.cfgMoves, why: BASE.cfgWhy });
ok("...and the next run reads them back and says so at the prompt",
  BASE.cfgSecondRunRead === 1 && BASE.cfgSecondRunFire === 1,
  { read: BASE.cfgSecondRunRead, said: BASE.cfgSecondRunFire });
ok("Quit Game ends the run and names ITSELF, not the key nobody pressed",
  BASE.menuQuitWhy === "Quit Game" && BASE.menuQuitFrames < 20,
  { why: BASE.menuQuitWhy, frames: BASE.menuQuitFrames });
ok("the startup line names the keys from the live table",
  BASE.saysEscape === 1 && BASE.saysForwardKeys === 1 && BASE.saysMenuCounts === 1, BASE);
ok("a sensitivity outside the slider's range is refused by name",
  BASE.sensRefused === 2 && BASE.sensSaidRange === 1, BASE);

/* ---- verdict --------------------------------------------------------------------------------- */

const failed = results.filter((r) => !r.ok);
console.log("");
console.log(failed.length
  ? `FAIL  ${failed.length}/${results.length}: ${failed.map((r) => r.name).join("; ")}`
  : `PASS  ${results.length} clauses: escape pauses and draws, ${BASE.pausedFrames} frames went by `
    + `without a tic, New Game restarts in the same window, a rebind takes the key off every other `
    + `action and survives the process as \`${BASE.cfgFireRow}\``);
process.exit(failed.length ? 1 : 0);
