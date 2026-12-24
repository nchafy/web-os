// The advance table, measured in the engine that will draw it.
//
// Why this exists. `src/kernel/advance.mjs` carries one committed table and its header claimed that
// one table serves both engines, worst cross-engine disagreement 0.4522 px. That claim was measured
// against HEADLESS Firefox and is false for the headed browser a reader uses: measured
// 2026-12-23, Firefox 147 headed / macOS 26.7.2 / M2 Pro at dpr 2, the PROPORTIONAL face draws
// +4.88% to +8.72% wider than the table prices it, with a per-character spread reaching +27.61%
// (the comma at 24 px). That is a different face, not a scaled one, so no correction factor
// describes it. The monospace face agrees within 0.21% at every size, which is why a terminal
// looked right in both engines and a document did not.
//
// What it cost A READER. A program places each run itself -- it has to, the display list carries no
// layout -- so an under-priced run is drawn over the one after it. `src/bin/mdview.mjs` draws long
// proportional runs with code spans inside them, and in headed Firefox its text collided: measured
// at 750.8 px drawn into a 692 px slot, 58.8 px of overrun on one line. Reported by a reader
// looking at the screen, in both engines, after two rounds of measurement in HEADLESS browsers had
// found nothing -- which is the finding about the instrument, not about the font.
//
// Where it runs. The page, because the page has the fonts: a process realm has no canvas and the
// kernel worker is not the context the renderer draws in. It adds NO capability to a process --
// `/dev/advance` still publishes numbers a program reads and cannot ask to extend (constraint 41),
// and the only thing that changed is which numbers are true.
//
// What it is not. It is not a per-frame measurement and not a measuring service. It runs once, at
// kernel boot, over a fixed set: `TEXT_SIZES` by `ADV_CP_MIN..ADV_CP_MAX` by the four faces
// `ADV_FAMILIES` names.

import {
  ADV_CP_MIN, ADV_CP_MAX, ADV_FAMILIES, TEXT_SIZES, UI_FAMILY, MONO_FAMILY,
  DLT_BOLD, DLT_MONO, MAX_INLINE, advanceKey, encodeAdvances, advanceWidth,
} from "../abi.mjs";
import { fontFor } from "./surface.mjs";

/** The flag word each published face is measured under, DERIVED from `advanceKey` rather than
 *  written out: the key is what indexes the table, so deriving the pair keeps the four rows and
 *  the four flag words from drifting apart. */
const FACE_FLAGS = Object.freeze(
  [0, DLT_BOLD, DLT_MONO, DLT_MONO | DLT_BOLD].map((f) => Object.freeze({ key: advanceKey(f), f })),
);

/**
 * Every advance this system can draw, measured now, in `doc`.
 *
 * Returns a table shaped exactly like `src/kernel/advance.mjs`'s `ADVANCES`, or null when there is
 * no 2D context to measure in -- a caller MUST treat null as "keep the committed table" rather
 * than as an empty table, since an empty one prices every glyph at nothing.
 *
 * A canvas in the document and never an `OffscreenCanvas`. That distinction is the measurement:
 * an OffscreenCanvas in headless Firefox agreed with the committed table to 0.08%, while a document
 * canvas in the headed browser disagreed by up to 27.61%, so a measurement taken off the wrong kind
 * of context reports that there is nothing to fix. The canvas is 1x1 and is never appended, which
 * `measureText` does not require -- what it requires is the document's own font set.
 */
export function measureAdvances(doc = globalThis.document) {
  if (!doc || typeof doc.createElement !== "function") return null;
  let g = null;
  try {
    const cv = doc.createElement("canvas");
    cv.width = 1;
    cv.height = 1;
    g = cv.getContext("2d");
  } catch {
    return null;
  }
  if (!g || typeof g.measureText !== "function") return null;

  const adv = {};
  for (const face of FACE_FLAGS) {
    const rows = {};
    for (const size of TEXT_SIZES) {
      g.font = fontFor(face.f, size);
      const row = new Array(ADV_CP_MAX - ADV_CP_MIN + 1);
      for (let cp = ADV_CP_MIN; cp <= ADV_CP_MAX; cp += 1) {
        /* rounded to the committed table's own precision, and that is a size decision rather than
         * a numeric one: `encodeAdvances` writes each number with `join`, so a raw double spends
         * up to 17 characters where four decimals spend six, and the whole table has to fit
         * `MAX_INLINE` or a program's single read is TRUNCATED. Four decimals of a surface pixel
         * is 0.0001 px, which no run of 95 glyphs can accumulate into a visible shift. */
        row[cp - ADV_CP_MIN] = Math.round(
          g.measureText(String.fromCodePoint(cp)).width * 1e4) / 1e4;
      }
      rows[size] = Object.freeze(row);
    }
    adv[face.key] = Object.freeze(rows);
  }

  return Object.freeze({
    measured: `measured in this browser at boot; ua=${advUa()}`,
    families: Object.freeze({ ui: UI_FAMILY, mono: MONO_FAMILY }),
    adv: Object.freeze(adv),
  });
}

/** A short, non-identifying tag for which engine took the measurement, so `/dev/advance`'s own
 *  header says where its numbers came from. The FULL user-agent string is deliberately not used:
 *  it is a reader's browser and build, and this file's output is a world-readable device. */
function advUa() {
  const ua = String((globalThis.navigator && globalThis.navigator.userAgent) || "");
  if (/\bFirefox\//.test(ua)) return "gecko";
  // Headless chrome spells itself `HeadlessChrome/`, so a `Chrome/` test alone falls through to
  // the `Safari/` token every Chromium UA also carries and reports a headless Chrome as webkit --
  // measured, and it is the engine this tree's whole suite runs in.
  if (/\b(?:Headless)?Chrome\/|\bChromium\//.test(ua)) return "blink";
  if (/\bSafari\//.test(ua)) return "webkit";
  return "unknown";
}

/**
 * The measured table as the bytes `/dev/advance` serves, plus how far it moved the committed one.
 *
 * `{text, worstPct, worstAt, ua}` on success and null when nothing could be measured. `worstPct`
 * is the largest per-size disagreement with `committed`, as a PERCENTAGE of a whole sample string
 * rather than of one glyph: what a reader loses is a run overrunning its neighbour, and a run is
 * what accumulates the error. It is reported rather than acted on -- a boot that measured a table
 * uses it whether it moved by 0% or by 30%, and the figure exists so a gate and a reader can tell
 * the two engines apart.
 */
export function advanceBytes(committed, doc = globalThis.document) {
  const table = measureAdvances(doc);
  if (!table) return null;
  let text = "";
  try {
    text = encodeAdvances(table);
    /* The same ceiling `src/kernel/advance.mjs` asserts for the committed table. `/dev/advance` is
     * read in one call, so a table over `MAX_INLINE` is read TRUNCATED -- a program would decode a
     * prefix, find rows missing, and price those glyphs as substitutes while nothing reported a
     * thing. Refusing here falls back to the committed table, which is wrong for this engine but
     * whole. */
    if (text.length > MAX_INLINE) return null;
  } catch {
    // A table this ABI refuses is not published: the committed one is wrong for this engine, but
    // bytes no decoder accepts leave every program with no table at all, which is worse.
    return null;
  }
  const SAMPLE = "The quick brown fox jumps over the lazy dog, 0123456789.";
  let worstPct = 0;
  let worstAt = "";
  for (const face of FACE_FLAGS) {
    for (const size of TEXT_SIZES) {
      const was = advanceWidth(committed, SAMPLE, { size, flags: face.f });
      const now = advanceWidth(table, SAMPLE, { size, flags: face.f });
      if (!was || !now) continue;
      const pct = Math.abs(now / was - 1) * 100;
      if (pct > worstPct) {
        worstPct = pct;
        worstAt = `${face.key}@${size}`;
      }
    }
  }
  return {
    text,
    worstPct: Math.round(worstPct * 100) / 100,
    worstAt,
    ua: advUa(),
  };
}
