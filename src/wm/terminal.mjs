// The terminal widget: a screen, a keyboard, and nothing else.
//
// IT DOES NOT ECHO (constraint 161): the character the user sees is the pty's echo, round-tripped
// through the kernel's line discipline and back in via /dev/console.
//
// It understands plain text, `\r`, `\n`, and the destructive erase `\b \b` the line discipline
// writes for VERASE (`src/kernel/pty.mjs`); nothing here emits or parses an escape sequence.

/** Where the screen scrolls from: a terminal is not a log. */
const MAX_LINES = 400;

/** The class on the `pre` that says the keyboard is somewhere else, which is what turns the
 *  selection from a filled block into an outlined one. Named here because `src/wm/aero.mjs` keys
 *  two rules off it and this widget is the only writer. */
export const IDLE_CLASS = "is-sel-idle";

/** How near the bottom still counts AS the bottom, for `render`'s follow-the-tail test. One CSS px,
 *  because `scrollHeight - clientHeight - scrollTop` carries a sub-pixel residue from a fractional
 *  line height and an exact `=== 0` reads a reader who never touched the wheel as one who scrolled
 *  away. */
const STICK_SLOP_PX = 1;

/** Bytes for a key event, or null for a key this terminal does not send. Control characters are
 *  produced here and nowhere else: `event.key` for Ctrl-C is "c" with `ctrlKey` set, so without the
 *  translation 0x03 never arrives and `ISIG`/`VINTR` never raises SIGINT. */
export function bytesForKey(event) {
  const { key, ctrlKey, altKey, metaKey } = event;
  if (metaKey) return null;              // a browser or OS shortcut, not ours to take
  if (ctrlKey && !altKey) {
    if (key.length === 1) {
      // The C0 range: Ctrl-@ is 0, Ctrl-A is 1 ... Ctrl-Z is 26, then [ \ ] ^ _ as 27..31.
      // Uppercased first, so one subtraction covers both cases of the letter Chrome reports.
      const c = key.toUpperCase().charCodeAt(0);
      if (c >= 64 && c <= 95) return new Uint8Array([c - 64]);
    }
    return null;
  }
  // Enter is LINE FEED, not carriage return: `src/kernel/pty.mjs` commits a canonical line on byte
  // 10 and implements no `ICRNL`, so sending 13 types a line the shell never receives.
  if (key === "Enter") return new Uint8Array([10]);
  if (key === "Tab") return new Uint8Array([9]);
  if (key === "Backspace") return new Uint8Array([127]); // DEL, the pty's default VERASE
  if (key === "Escape") return new Uint8Array([27]);
  if (key.length === 1) return new TextEncoder().encode(key);
  return null;
}

export class Terminal {
  /** `spec.into` is the window's client area; `spec.onKeys` takes a Uint8Array AND THE EVENT AND A
   *  `WKEY_*` and is the one route off this widget. The event travels because a window event record
   *  carries the modifiers that were held, and `isTrusted` is readable nowhere else. Exactly one of
   *  the first and the third is set: bytes with a sym of 0, or null with a sym. */
  constructor(spec) {
    this.onKeys = spec.onKeys;
    /** Kept apart because a single string has no cursor for `\r` and `\b` to move within. */
    this.lines = [];
    this.line = "";
    this.col = 0;
    /** The screen scrolls at MAX_LINES; this does not. */
    this.transcript = "";
    this.bytesIn = 0;
    this.keyBytesOut = 0;
    /** Keys from the BROWSER's own input pipeline, and keys a script synthesised. A
     *  `new KeyboardEvent` exercises this handler and nothing in front of it, and `isTrusted` is
     *  the only way to tell them apart, so M4a's check asserts on `trustedKeys`, not bytes sent. */
    this.trustedKeys = 0;
    this.synthKeys = 0;
    /** The PRINTABLE characters this widget has sent, in order, so a checker can derive what the
     *  echo should contain rather than agree a string with the thing being checked. */
    this.printableSent = "";
    this.decoder = new TextDecoder("utf-8", { fatal: false });
    /** Whether the keyboard is in this window. TRUE FROM BIRTH because `WinHost.#create` focuses
     *  the widget it has just made, so a field starting false would draw the first selection as an
     *  outline on a window that is in fact focused. `setFocused` is the one writer. */
    this.focused = true;
    /** How many outline boxes the last idle draw put up, so a check can read that the unfocused
     *  state is DRAWN and not merely declared. */
    this.selBoxes = 0;

    const pre = document.createElement("pre");
    pre.className = "terminal";
    pre.tabIndex = 0;
    pre.setAttribute("role", "textbox");
    pre.setAttribute("aria-multiline", "true");
    pre.setAttribute("aria-label", "Terminal");
    pre.addEventListener("keydown", (e) => this.#key(e));
    /** WHERE A press puts the keyboard, asked rather than assumed.
     *
     *  A `pre` is `tabIndex = 0` and `role = "textbox"` and is NOT an editing host, so no mobile
     *  browser raises a keyboard for it — the terminal was unreachable by hand, measured
     *  (constraint 370). The host owns the element that IS one, because the same problem exists for
     *  a surfaced window's canvas and a widget cannot answer for a window it is not in.
     *
     *  Null means "this widget's OWN", and that is the default and the mouse's path: a host that
     *  passes nothing, and every host that does not load `src/wm/winhost.mjs` at all, gets exactly
     *  the behaviour this file had. */
    this.focusTarget = typeof spec.focusTarget === "function" ? spec.focusTarget : null;
    /** The host's `event` → `WKEY_*` table, or null. See `#key`. */
    this.symFor = typeof spec.symFor === "function" ? spec.symFor : null;
    pre.addEventListener("pointerdown", () => this.focus());
    /** And the browser's own focus is refused when the keyboard is elsewhere — measured, and the
     *  redirect above does not work without it.
     *
     *  A `pre` with `tabIndex = 0` is focusable, so pressing it focuses it by default action, after
     *  the `pointerdown` listener has already moved focus to the helper. The reading was
     *  `activeElement: PRE.terminal` on a device where the helper had correctly held it a moment
     *  earlier, and the helper's `beforeinput` then reached nothing: the terminal still could not
     *  be
     *  typed into. `mousedown` is where that default lives.
     *
     *  CONDITIONAL, and the condition is the point. With no `focusTarget`, or one that answers
     *  null,
     *  nothing is prevented and the mouse's focus path is exactly what it was — which is what the
     *  note above promises and what would otherwise be a silent change to every desktop host. */
    pre.addEventListener("mousedown", (e) => {
      if (this.focusTarget && this.focusTarget()) e.preventDefault();
    });
    /** THE SCREEN AS ONE TEXT NODE, and `render` assigns its `data` rather than the element's
     *  `textContent`. The element's text is byte for byte what it was — `textContent`
     *  concatenates descendants and the overlay below holds none — but a `textContent` assignment
     *  REPLACES every child, which would take the overlay with it on each byte of output. */
    this.textNode = document.createTextNode("");
    pre.append(this.textNode);
    /** WHERE THE UNFOCUSED SELECTION IS DRAWN. Zero-sized and out of flow, so it adds no layout to
     *  a `pre` whose whitespace is significant and contributes nothing to `textContent`; its
     *  children are positioned against the `pre`'s own padding box and therefore scroll with the
     *  text. The FOCUSED state is not drawn here at all — see `#drawSelection`. */
    const sel = document.createElement("div");
    sel.className = "terminal-sel";
    sel.setAttribute("aria-hidden", "true");
    /* THE GEOMETRY IS INLINE AND THE COLOUR IS THE SKIN'S, which is the split `src/wm/surface.mjs`
     * already makes for a canvas and `#softKeys` for its helper: a host that does not install
     * `src/wm/aero.mjs` still gets a widget that does not break. Out of flow it contributes
     * nothing; STATICALLY POSITIONED — which is what an unskinned host would leave it — it is a
     * block box with a real height inside a `pre` whose whitespace is significant, so it would
     * shift the very text five proof pages assert on. `position: relative` on the `pre` is here
     * for the same reason: it is what makes the boxes resolve against the screen's own padding box
     * and scroll with the glyphs. */
    sel.style.cssText = "position:absolute;left:0;top:0;width:0;height:0;pointer-events:none";
    pre.style.position = "relative";
    pre.append(sel);
    this.selEl = sel;
    /* The selection is the DOCUMENT's, so its changes are reported on the document and not on the
     * element that holds the text. The handler is cheap and returns at once for a focused widget
     * or a selection that is not in this one, and it removes itself once the element is gone —
     * `WinHost` destroys a text window by removing the `pre` and calls nothing here. */
    this.onSelChange = () => {
      if (!pre.isConnected) {
        pre.ownerDocument.removeEventListener("selectionchange", this.onSelChange);
        return;
      }
      this.#drawSelection();
    };
    pre.ownerDocument.addEventListener("selectionchange", this.onSelChange);
    // A SCROLL MOVES THE TEXT UNDER A SELECTION THAT DID NOT CHANGE, and the boxes are in the
    // text's own coordinates, so they are re-measured rather than left where the glyphs were.
    pre.addEventListener("scroll", () => this.#drawSelection());
    spec.into.append(pre);
    this.el = pre;
    this.render();
  }

  focus() {
    const to = this.focusTarget ? this.focusTarget() : null;
    (to || this.el).focus();
  }

  /**
   * THE WIDGET GOES, AND SO DOES WHAT IT PUT ON THE DOCUMENT.
   *
   * `selectionchange` is reported on the DOCUMENT and not on the element, so removing the `pre` is
   * not enough: the listener survives it, retaining this widget and its unbounded `transcript`.
   * Ten opened and closed terminals left ten of them, and in a session where nobody touches a
   * selection again the self-removing guard inside the handler never runs.
   *
   * CALLED FROM BOTH REMOVAL SITES in `src/wm/winhost.mjs` — the destroy and the surface swap —
   * because a window that becomes a surface sheds its text widget exactly as a closed one does.
   * Safe to call twice: the element is removed once and `removeEventListener` on a handler that is
   * no longer registered does nothing.
   */
  destroy() {
    this.el.ownerDocument.removeEventListener("selectionchange", this.onSelChange);
    this.el.remove();
  }

  /**
   * WHERE THE KEYBOARD IS, as the host sees it — not as the `pre` sees it.
   *
   * `WinHost.#focus` is the one caller, because it is the one place that already knows: on a
   * coarse-pointer device the keyboard lives in the 1x1 helper textarea and this `pre` is NEVER
   * focused (constraint 370), so a widget reading its own `:focus` would draw every selection on
   * a touchscreen as the unfocused one.
   */
  setFocused(on) {
    const next = !!on;
    if (next === this.focused) return;
    this.focused = next;
    this.el.classList.toggle(IDLE_CLASS, !next);
    this.#drawSelection();
  }

  /**
   * THE UNFOCUSED SELECTION, AS BOXES. One per rect the browser reports for the range.
   *
   * TWO PAINTERS, ONE GEOMETRY, and the split is the whole design. A focused selection is a solid
   * fill with the glyphs inverted over it, which is exactly what `::selection` does and does
   * perfectly — so `src/wm/aero.mjs` paints that one and this draws nothing. `::selection` accepts
   * only colour, background-color, text-decoration and text-shadow
   * <https://drafts.csswg.org/css-pseudo-4/#highlight-styling>, so an OUTLINE is not expressible
   * there at any price; this draws it instead, from the rects the browser measured for the same
   * range. The two states are exclusive, so nothing is ever painted twice.
   */
  #drawSelection() {
    const el = this.selEl;
    if (!el) return;
    while (el.firstChild) el.firstChild.remove();
    this.selBoxes = 0;
    if (this.focused) return;
    const view = this.el.ownerDocument.defaultView;
    const sel = view ? view.getSelection() : null;
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
    const range = sel.getRangeAt(0);
    // The selection may be anywhere in the document; only this widget's own text is this widget's
    // to draw. `intersectsNode` and not `containsNode`, so a selection begun in one window and
    // dragged across this one still shows the part that is here.
    if (!range.intersectsNode(this.el)) return;
    // THE BORDER BOX, and `scrollLeft`/`scrollTop` put the rects back into the text's coordinates:
    // the boxes are children of a scrolling `pre`, so they travel with the glyphs they mark.
    const base = this.el.getBoundingClientRect();
    const doc = this.el.ownerDocument;
    for (const r of range.getClientRects()) {
      if (r.width <= 0 || r.height <= 0) continue;
      /* A RECT THAT IS NOT OVER THIS SCREEN BELONGS TO ANOTHER ELEMENT THE RANGE SPANS. A drag
       * that began outside this window reports rects for every box it crossed, and drawing one of
       * those here would put a mark on text it is not over. */
      if (r.right <= base.left || r.left >= base.right) continue;
      if (r.bottom <= base.top || r.top >= base.bottom) continue;
      const box = doc.createElement("div");
      box.className = "terminal-sel-box";
      // POSITIONED INLINE for the container's reason, and only the BORDER is the skin's.
      box.style.position = "absolute";
      box.style.boxSizing = "border-box";
      box.style.left = `${r.left - base.left + this.el.scrollLeft}px`;
      box.style.top = `${r.top - base.top + this.el.scrollTop}px`;
      box.style.width = `${r.width}px`;
      box.style.height = `${r.height}px`;
      el.append(box);
      this.selBoxes += 1;
    }
  }

  #key(event) {
    const bytes = bytesForKey(event);
    /* A KEY THAT IS NOT BYTES TRAVELS AS A KEYSYM, which is the surfaced window's rule
     * (`WinHost.#surface`'s `keydown`) applied to a text one. Without it `bytesForKey` answers
     * null for every arrow and the press reaches no process at all: the browser then scrolls the
     * `pre` as its default action, so Up walked the scrollback instead of the shell's history.
     *
     * `symFor` IS INJECTED AND DEFAULTS TO NULL. `keysymForKey` lives in `src/wm/winhost.mjs`,
     * which imports this module — so the table is handed down rather than imported back up, and a
     * host that passes nothing gets exactly the vocabulary this widget had. */
    const sym = bytes ? 0 : (this.symFor ? this.symFor(event) : 0);
    if (!bytes && !sym) return;
    // Without this the byte is sent AND Tab moves focus out, Backspace navigates. For a keysym it
    // is what stops the arrows scrolling the screen out from under the line being typed.
    event.preventDefault();
    if (event.isTrusted) this.trustedKeys += 1; else this.synthKeys += 1;
    if (bytes) {
      this.keyBytesOut += bytes.length;
      for (const b of bytes) {
        if (b >= 0x20 && b < 0x7f) this.printableSent += String.fromCharCode(b);
      }
    }
    /* And nothing is drawn (constraint 161).
     *
     * `bytes` IS NULL FOR A KEYSYM, which is `bytesForKey`'s own answer and what `WinHost.#keys`
     * discriminates on — an empty `Uint8Array` is truthy there and would be packed as a record
     * carrying neither bytes nor a sym, which every process drops. A host that passed no `symFor`
     * cannot reach this: `sym` is 0 for it and the guard above has already returned. */
    this.onKeys(bytes, event, sym);
  }

  /** Bytes from the pty. The only thing that may change the screen. `stream: true` is load-bearing:
   *  a multi-byte character can be split across two reads of the master. */
  write(bytes) {
    this.bytesIn += bytes.length;
    const text = this.decoder.decode(bytes, { stream: true });
    this.transcript += text;
    for (const ch of text) {
      if (ch === "\n") {
        this.lines.push(this.line);
        this.line = "";
        this.col = 0;
      } else if (ch === "\r") {
        this.col = 0;
      } else if (ch === "\b") {
        if (this.col > 0) this.col -= 1;
      } else if (ch === "\x07" || ch === "\x00") {
        // A bell with no speaker, and a NUL. Dropped rather than rendered as a glyph.
      } else {
        // Overwrite at the cursor, which is what makes `\b` space `\b` erase: appending would
        // paint "a\b \b" as four cells.
        this.line = this.line.slice(0, this.col) + ch + this.line.slice(this.col + 1);
        this.col += 1;
      }
    }
    if (this.lines.length > MAX_LINES) this.lines.splice(0, this.lines.length - MAX_LINES);
    this.render();
  }

  /** Draw, and FOLLOW THE TAIL ONLY IF THE READER WAS ALREADY AT IT.
   *
   *  An unconditional `scrollTop = scrollHeight` runs on every byte of output, which makes
   *  scrollback unusable: scroll up, and the next line snaps the view back down. */
  render() {
    const el = this.el;
    const wasAtTail = el.scrollHeight - el.clientHeight - el.scrollTop <= STICK_SLOP_PX;
    this.textNode.data = [...this.lines, this.line].join("\n");
    if (wasAtTail) el.scrollTop = el.scrollHeight;
    // The glyphs moved, so the boxes marking them are re-measured. Writing `data` collapses a
    // selection that spanned the replaced text, in which case this draws nothing.
    this.#drawSelection();
  }

  /** What is on the screen — what a reader would see, which is what M4a's check asks. */
  screen() {
    return [...this.lines, this.line].join("\n");
  }
}
