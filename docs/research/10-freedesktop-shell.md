# 10 — how Linux actually splits the desktop, the panel and the menu

Taken 2026-12-01, because M25's deletion hit a conflict this repo had no research to answer: the
desktop's icons and the shell's menus are published on ONE window here, and the taskbar finds that
window by `entry.role === WROLE_DESKTOP`, so only one of the two jobs can keep the role.

**The gap is the finding.** `docs/research/01-09` cover webOS clones, hobbyist kernels and browser
runtimes. A grep for `ewmh`, `xdg`, `freedesktop`, `nautilus` or `_NET_WM` across `docs/` returned
**0 hits** before this file. The standards that govern exactly this question had never been read.

## 1. A desktop and a panel are different WINDOW TYPES on different clients

The Extended Window Manager Hints spec defines `_NET_WM_WINDOW_TYPE`, and it has **14 values**
([wm-spec §5](http://specifications.freedesktop.org/wm/latest/ar01s05.html)). The two that matter:

- **`_NET_WM_WINDOW_TYPE_DESKTOP`** — "indicates a desktop feature", which "can include a single
  window containing desktop icons with the same dimensions as the screen", and exists so the
  desktop environment can "have full control of the desktop, without the need for proxying root
  window clicks".
- **`_NET_WM_WINDOW_TYPE_DOCK`** — "indicates a dock or panel feature. Typically a Window Manager
  would keep such windows on top of all other windows."

The spec says nothing about whether either is decorated, and nothing about DESKTOP's stacking. The
other twelve are `TOOLBAR`, `MENU`, `UTILITY`, `SPLASH`, `DIALOG`, `DROPDOWN_MENU`, `POPUP_MENU`,
`TOOLTIP`, `NOTIFICATION`, `COMBO`, `DND`, `NORMAL`.

**This repo has two roles where EWMH has fourteen types** (`WROLE_NORMAL`, `WROLE_DESKTOP`,
`WROLE_LIMIT: 1` in `src/abi.mjs`). The conflict M25 hit is the direct consequence: two distinct
EWMH types were being asked to share one role.

## 2. The FILE MANAGER drawing the desktop is the Linux norm, not a novelty

The DESKTOP type's own description — a full-screen window of desktop icons — is what a file manager
puts there. `nautilus --force-desktop` and `pcmanfm --desktop` are the two best-known. So M25's
direction, from the owner's *"shouldnt the desktop be essentialyl jsut another folder that is
visualized?"*, is the mainstream Linux arrangement and not an experiment. **D43 is independently
corroborated.**

## 3. A MENU is built from FILES ON DISK, not from a running program

The Desktop Menu Specification: "Information about each application (menu item) is stored in a
desktop entry", and "an XML configuration file defines the hierarchical arrangement (layout) of
menu items" ([menu-spec](http://specifications.freedesktop.org/menu/latest/)).

So in Linux the panel does **not** ask the desktop for its menu. Both read the filesystem
independently, and neither is the other's source.

## 4. A SHORTCUT IS A FILE, and it carries argv

A desktop entry is a "configuration file describing how a particular program is to be launched, how
it appears in menus"
([desktop-entry §recognized keys](http://specifications.freedesktop.org/desktop-entry/latest/recognized-keys.html)):

| key | what the spec says |
| --- | --- |
| `Type` | three values: `Application`, `Link`, `Directory`. An unknown type is ignored |
| `Exec` | **"Program to execute, possibly with arguments."** Required unless `DBusActivatable` |
| `Name` | "Specific name of the application" |
| `Icon` | an absolute path is used as-is, else the Icon Theme Spec's lookup |
| `NoDisplay` | *"this application exists, but don't display it in the menus"* |
| `Hidden` | the user deleted it at their level; equivalent to the file not existing |
| `Categories` | "Categories in which the entry should be shown in a menu" |

**THIS ANSWERS A QUESTION `MILESTONES.md` §M25 RECORDED AS UNDETERMINED.** That section says of the
desktop's five synthetic shortcuts: *"All five live desktop icons are non-files, `ensureDeskDir`
forbids inventing files, and no argv-bearing shortcut object exists in the ABI. Delete them,
reverse the no-invented-files rule, or add a shortcut to userland's association table — materially
different options, not settled here."*

Linux's answer is a fourth option none of those three described, and it keeps every constraint: **a
shortcut IS a file**, so `ensureDeskDir`'s rule against inventing files is untouched — the file is
a desktop entry, and `Exec` is the argv the ABI was said to lack. `NoDisplay` is also what this
repo spells `HIDDEN_FROM_MENU` in `src/bin/desktop.mjs`.

## 5. What this means HERE, and the one place the analogy does not carry

The Linux split is: **nautilus owns the desktop window; the panel owns a dock window; the menu
comes off disk.** Two of those three transfer directly.

The third does not, and **D39 is why**: this repo's panel is drawn PAGE-SIDE, so it is not a client
and has no window — and a page cannot reach the VFS, because only a process holds syscalls. So the
menu cannot come off disk the way a Linux panel's does. Some process must read the filesystem and
hand rows over, and that is exactly what `win_items` is and what `src/bin/desktop.mjs` does.

**So the Linux-shaped resolution is a SECOND ROLE, and the spec supplies its name.**
`src/bin/desktop.mjs` minus the icons is the panel's data provider — a dock. It takes
`WROLE_DOCK`, modelled on `_NET_WM_WINDOW_TYPE_DOCK`: frameless, absent from the window list and
from the taskbar's own buttons, never raised. `files --desktop` keeps `WROLE_DESKTOP`, modelled on
`_NET_WM_WINDOW_TYPE_DESKTOP`. The taskbar then has two lookups instead of one overloaded one, and
`--negative no-items` keeps its grip on the menus, so **D39's evidence is not spent**.

An invented `WROLE_SHELL` was the alternative and is rejected: it names the same thing with a word
no other system uses.

## 6. Not adopted, and why

- **The XML menu layout file.** `Categories` plus a layout file is a generality this shell has no
  second consumer for. `WITEM_*` flags already carry placement.
- **XEmbed / StatusNotifierItem for the tray.** Linux has each application publish its own tray
  icon rather than the desktop publishing all of them. `src/wm/taskbar.mjs`'s `trayRows` already
  derives from `host.frames`, so a live window is what makes an icon exist — already half of this
  shape. Moving the REST off `src/bin/desktop.mjs` is a separate change with its own evidence to
  preserve.
- **A desktop-entry PARSER, for now.** Section 4 settles what a shortcut should be; writing the
  parser is its own slice and `MILESTONES.md` should carry it as owed rather than this file
  implying it exists.
