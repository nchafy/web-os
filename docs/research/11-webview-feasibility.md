# 11 — can this OS hold a web view? Measured before anything was designed

Taken 2026-12-02, on the owner's question: *"it may make more sense to abstract viewing gpx through
a browser in the operating system. what do you think of that? if so, what are the gaps we need to
close to enable browser support?"*

`bench/m26-webview/probe.py` (Chrome 158) and `bench/m26-webview/firefox-coep.py` (Firefox, over
WebDriver BiDi). Five worlds, two engines. The second origin is a **second port on loopback** — a
genuine cross-origin by the same-origin rule — because a probe that embedded a real website would
be measuring somebody else's headers and would fail for reasons that are not about this system.

## The result

| world | Chrome | Firefox |
| --- | --- | --- |
| `COEP: require-corp` — what `scripts/serve.py` ships | isolated, frame **BLOCKED** | isolated, frame **BLOCKED** |
| `COEP: credentialless`, header alone | isolated, frame **BLOCKED** | isolated, frame **BLOCKED** |
| `COEP: credentialless` + `<iframe credentialless>` | isolated, frame **LOADS** | isolated, frame **BLOCKED** |
| `require-corp`, embedded origin sends `CORP: cross-origin` | isolated, frame **LOADS** | isolated, frame **LOADS** |
| `require-corp`, **same-origin** frame | isolated, frame **LOADS** | isolated, frame **LOADS** |

**Cross-origin isolation and `SharedArrayBuffer` survived every world, in both engines.** That was
the first thing worth knowing: a web view does not cost the kernel. The syscall channel IS a
SharedArrayBuffer (constraint 1), so a policy that broke isolation would have ended the question.

## Three conclusions, and the first two are what the owner asked for

1. **Browsing the open web is not reachable cross-engine.** It works in Chrome and only in Chrome,
   through `<iframe credentialless>` — and **the document header alone loads nothing**, so a design
   that set `COEP: credentialless` and no attribute would ship a web view that is permanently
   blank in both engines. `CLAUDE.md` records five milestones lost to Chrome-only readings; this is
   that shape exactly, caught before an ABI was written.
2. **A web view over content this system serves needs nothing new.** Same-origin, and any origin
   that sends `Cross-Origin-Resource-Policy: cross-origin`, load in **both** engines under the
   policy already shipped — no header change, no Chrome-only attribute. So "embed a document this system
   serve" is available today and "browse the web" is not. Those are different features and the
   second is not a superset worth waiting for.
3. **The embedded frame has every capability M6 strips from a process**, in both engines, measured
   by asking the frame itself through `postMessage` (the parent cannot read into it, which is the
   point): `fetch`, `XMLHttpRequest`, `WebSocket`, `indexedDB`, `caches`, `Worker`,
   `navigator.storage`, `URL.createObjectURL` — all eight of `src/libos/lockdown.mjs`'s `TARGETS`.
   It is also **not itself cross-origin isolated**, so a frame can never host a kernel of its own.

## What it would take to keep the one invariant

A frame dropped into a window body by the page is two lines and breaks everything: an iframe is not
a process, it reaches the network and storage directly, and none of it goes through the syscall
channel. That is the predecessor's failure mode — apps that imported the filesystem.

**The shape that survives is the SURFACE's.** M8 measured that a transferred `OffscreenCanvas`
cannot be handed to a process, so the kernel owns the canvas and a process sends a display list
(D31, constraint 219). A web view would be the same arrangement: a process asks by syscall, the
kernel accounts and owns the frame, the page creates it sandboxed, and the process sends navigation
commands and receives events. **The process gains no capability; the SYSTEM grants a window-shaped
one.** That is auditable, which is the test.

Still open, and none of it measured here:

- **A fourth content mode.** A window is TEXT, SURFACE or DESKTOP, and `#surface`'s docstring says
  exactly one renderer is live — the invariant M25's role slice just repaired.
- **Teardown and accounting.** Constraint 15: a process holds only integers, so the frame must be
  kernel-released at `terminate()`. Constraint 49's governor accounts blurred area and knows
  nothing about a frame's cost.
- **Focus and input.** An iframe takes its own keyboard. The chord dispatcher is a capture-phase
  listener in `src/wm/taskbar.mjs`; whether Alt+\` survives a focused frame is measurable now and
  was not measured.
- **The security decision, which is the owner's.** M6 is documented as *hardening, not a security
  boundary*. A network-capable frame is a window that can exfiltrate.

## And it does not answer the GPX question

A web view over local content cannot show a **map**: tiles come from the network, and a frame that
is same-origin or CORP-cooperating is by definition not an arbitrary tile server. Chrome could
reach one and Firefox could not. Meanwhile `DL_LINE` already exists in `src/abi.mjs`
(`a0..a3 = x0,y0,x1,y1; a4 = rgba; a5 = width`), so a GPX track needs **no ABI change at all** and
works offline in both engines.

**So the browser is the wrong vehicle for GPX and a reasonable milestone on its own terms** — for
embedding documents this system serves, which is a real primitive and is available today.

## One correction this file owes

The probe first reported the frame's ability to set a cookie as *"what credentialless COSTS: a
logged-in site would be logged out."* That is a different claim and the measurement does not
support it: `credentialless` withholds a site's EXISTING credentials by giving the frame an
ephemeral jar, and a frame writing then reading its own cookie is consistent with that without
demonstrating it. Measuring the real cost needs a site a reader is logged in to, which a hermetic
probe deliberately does not have. The label now says what it measured.
