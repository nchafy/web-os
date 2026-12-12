# Context

Background for a reader who has not built an operating system, has not used the other web OSes,
and has not seen the predecessor. Nothing here is normative — `docs/CONSTRAINTS.md` is.

---

## 1. What an operating system actually is

An operating system solves one problem: one computer, many programs that all want it. With nothing
in the middle, any program could read any other's memory, overwrite any file, and hold the
processor forever. The OS is that middle, built from about six ideas.

**A process** is a running program: the instance, not the file on disk. Its number is its **pid**,
and everything else names it by that number.

A process needs no window — a web server, a backup job and a clock have no visible surface — and it
may own two windows, or close its window and keep running.

**The kernel** is the one program allowed to touch the disk, memory and the screen: a specific
privileged thing behind a hard wall, not "the OS's code" loosely speaking.

**A syscall** is a process's only route to the kernel. A process cannot write a file: it calls
`write()`, and the kernel writes it after checking whether this process may. Linux has a few
hundred — `open`, `read`, `write`, `close`, `kill`, `mkdir`. That list, with the arguments and the
errors, is the **ABI**: an operating system's real interface.

The wall between a process and the kernel is what makes something an operating system.

**The filesystem** is more than storage. In Unix it is the system's *namespace*, where everything
has a name: documents, the mouse (`/dev/input/mouse0`), the random number generator
(`/dev/random`), every running process (`/proc/4812/status`).

Files carry **permissions**, a mode and an owner. Every process carries an identity. Permissions
without a caller identity are decoration.

A **mount** makes two stores one tree: a USB stick appears at `/media/usb`, thereafter part of the
same namespace.

**The shell** reads input and spawns processes. `ls | grep txt | wc -l` starts three and connects
them with **pipes**, one-way channels where one process's output is another's input. Neither `ls`
nor `wc` knows the other exists. That composition makes a command line more than a menu.

**Signals** interrupt a process. Ctrl-C sends `SIGINT`. `kill -9` sends `SIGKILL`, which cannot be
refused.

**What is *not* the operating system:** the window manager. Title bars and the taskbar are another
program, replaceable on Linux while the machine runs. Windows 7's glass, taskbar and Snap are a
skin over a kernel that does not care what it looks like. The two goals here are different layers,
not competing ones.

---

## 2. Why a browser makes this hard

A web page is the opposite of an operating system. All the JavaScript on a page runs in one
**realm** — one shared global namespace — on one thread, and every script can read and modify every
other script's variables.

Nor can a browser **preempt**. A real kernel interrupts a running program thousands of times a
second to give someone else a turn; in a browser, a function that loops forever freezes the tab
until it stops.

Four primitives make it possible anyway, and the architecture is those four.

**A Worker** is a separate thread with its own realm. It cannot touch the page's variables, only
exchange messages, and it can be `terminate()`d. That is the kill.

**SharedArrayBuffer** is memory two threads both see. With `Atomics.wait()` a Worker pauses itself
on a location until someone changes it — a **futex**, the primitive real kernels block on. It lets
a process call `read()` and genuinely wait instead of being forced into callbacks.

**OPFS** is real file storage in the browser, with *synchronous* access, uniquely, but only inside
a Worker.

Together: a process is a Worker, it blocks on a SharedArrayBuffer, and another Worker, the kernel,
replies. Measured at **14–16 µs per round trip**, faster than asynchronous message passing.

**The fourth piece is the price.** SharedArrayBuffer exists only under `COOP` and `COEP` from the
server, because SAB plus a precise timer is a Spectre side channel. Hence GitHub Pages cannot host
this, and fonts and assets must be self-hosted. Third-party *iframes* can never appear inside the
desktop — mostly the web's own `X-Frame-Options` policy rather than anything this project chose.

**Measured, not assumed:** map tiles work. `bench/coep-tiles/` loads OpenFreeMap vector tiles plus
OpenStreetMap, OpenTopoMap and Esri raster tiles under full isolation, with zero blocked requests
and a negative control proving the check can fail. Anything that sends
`Access-Control-Allow-Origin` is fine, because `require-corp` accepts a resource fetched in CORS
mode.

---

## 3. The other web operating systems

**daedalOS** (`dustinbrett.com`, `DustinBrett/daedalOS`) is the most impressive-looking and the most
instructive: a Windows-style desktop in React with a real filesystem, file associations,
drag-and-drop from the host OS, and emulators — DOS games, Flash, a whole VM — in windows.

It has no kernel. A "process" is a record holding a React component, and apps are components in the
page's own realm sharing one global namespace. The cost shows in its own source: `utils/globals.ts`
replaces `window.define` with a getter that **reads the JavaScript stack trace** to decide which app
receives the value, and hand-deletes global names after certain apps close — what thirty
third-party runtimes in one namespace costs.

*Its best idea, worth taking:* a build-time JSON index of a read-only filesystem image served over
HTTP, with a writable overlay on top — copy-on-write `/usr`, where `/usr` in M3 comes from.

**OS.js** (`demo.os-js.org`) is the most deliberately OS-shaped: a login screen, a service
registry, mountable filesystems, a package format. Everything is reached by name rather than by
import, a good discipline. But apps are `<script>` tags injected into the host page and receive the
real core object, so the denylist protecting it is decorative. It requires a Node server, and
without one its only read/write filesystem stops working.

**win32.run** and **RipenOS** are the predecessor's shape: a convincing desktop with no boundary
underneath, and less to teach than the two above.

**Two that matter more.** **Puter** (`HeyPuter/puter`) is the only surveyed system with a real wall:
every app runs on its own web **origin**, a boundary the browser itself enforces, with a
per-(user, app) token distinct from the desktop session. **anuraOS** has the opposite half — a
Unix-shaped runtime with pids, `kill`, stream stdio, shebang-dispatched exec and longest-prefix
mounts — on same-origin iframes: processes with no protection.

**Nobody has both.** That gap is this project's opening, and one measured finding explains why it
stayed open: a cross-origin iframe sits in a different *agent cluster*, so the kernel's
SharedArrayBuffer arrives there as `messageerror`. Puter's isolation and a shared blocking syscall
channel are mutually exclusive (constraint 12). The wall or the fast syscall, not both, so this
project takes the syscall and scopes the threat model to first-party code.

---

## 4. The predecessor, and what it got wrong

`../webxp` is a Windows XP desktop: windows dragging and resizing from eight edges, minimising into
their own taskbar buttons, a Start menu, 42 apps, and a working filesystem behind a terminal with
inodes, symlinks, hard links and permission bits.

It also has an 11,991-line harness that drives real mouse input through Chrome and reads the
geometry back, with a mode inverting every assertion to prove the tests can fail. That discipline
carries over — see `CLAUDE.md`.

Two decisions stopped it being an operating system.

**Apps import the filesystem.** `../webxp/apps/notepad/app.mjs` pulls in
`../webxp/shared/fs/fs.mjs`. Notepad does not *ask* for a file; it reaches in and takes it. The
permission bits in that filesystem can never be enforced, because there is no caller to check: the
app and the kernel are the same program.

**An app *is* its window.** The contract is `mount(root)`: an app is handed a DOM element and fills
it. An app with no window, an app with two windows, and an app that outlives its window are all
inexpressible. "End Process" means unmounting some HTML.

Neither is a bug. Both are the architecture, load-bearing for all 42 apps, which is why this is a
new repository rather than a refactor.

**What comes across:** `shared/fs/vfs.mjs` (1,301 lines of inode logic) as the layer above the
store; `../webxp/src/window.mjs` (836 lines) as the window manager; the terminal's parser; and the
harness. **What does not:** the app contract, and the assumption that file data is a JavaScript
string.

---

## 5. The thesis

See `README.md` §The thesis, which carries it with the measurement addresses.
