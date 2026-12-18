# A host directory, mounted

## The ask

*"how can we close this gap? it seems that path: null is an issue. and furthermore, i want to make
sure that the file system is persistent including edit history and paths in edit mode. similar to
actual linux file system"*

Settled with the owner before any of it was built (`docs/PROCEDURES.md` procedure 9 step 2):

- **A host directory mount**, not a sync of the session tree back into the repository. The
  repository is public and deploys to nickchafy.com, so documents a reader authors must not land
  in it.
- **No file history.** A real Linux filesystem keeps none — ext4's journal is for crash
  consistency, not versions — so git is the history and the filesystem stays Linux-shaped.

## What was already true, and what was not

The volume IS persistent and IS Linux-shaped: real inodes, a write-ahead journal, blobs named
`<ino>.<gen>` (26), O(1) rename, hard links. Three files a reader authored on `~/Desktop` were
recovered byte for byte out of Firefox's OPFS store after a server was closed, including a 109,232 B
PDF, with the journal still carrying every rename. **Nothing was lost and nothing needed fixing
about persistence.**

What was missing is a bridge to the host. The volume lives in the browser profile, so a reader's
work is only reachable from the origin that wrote it — and is invisible to the working tree, to git
and to every other program on the machine.

## Why `path: null` is the symptom and not the disease

Edit mode (463) sends a row's bytes back to **the provider path it was read from**. `USR_ENTRIES`
is a hand-written manifest, so a file created after boot has no row and no path to send it to;
`flush` answers 0 and the bytes stay in the volume.

Inventing a path for such a row does not close it. The server's allowlist is exact membership in
that same manifest — which is what makes traversal a non-question — so a derived path is a path the
server refuses, and `scripts/publish.py` would need a row too or the file is gone at the next mount.

**In a host mount the mapping is mechanical rather than curated**: `/mnt/host/notes/a.md` is
`notes/a.md` under the served root. Every path is derivable, including one created a moment ago, so
the gap closes by construction instead of by a second manifest.

## The shape

`SynthFS` is synchronous — `lookup` and `list` are sync closures and every method returns a value,
not a promise — so a filesystem answering each call over the network would make path resolution
async throughout `src/kernel/calls.mjs`. That is not this change.

`/usr` is the precedent and `HostTree` follows it: the directory is read ATOMICALLY at mount, reads
are served from memory, and a mutation is written through to the host. The flush point is
`F_SYNTH`'s `close` row, which 463 already established and which parks the caller through `settle`.

What a host mount adds over edit mode:

| | edit mode (463) | host mount |
| --- | --- | --- |
| which paths | the 136 `path:` rows | anything under the served root |
| a new file | no path, stays in RAM | path derived from its name |
| structure | content only | create, mkdir, unlink, rename propagate |
| safety rests on | exact membership in a manifest | containment under the root |

**That last row is the one to get right.** Edit mode could lean on membership: no spelling of `..`
is a `path:` row, so traversal was unreachable. A host mount has no such list, so `realpath`
containment under the served root becomes load-bearing rather than belt-and-braces, and every
endpoint re-checks it.

## Not in this change

- Rename and unlink propagation beyond the first slice.
- A second reader of the directory. The tree is read at mount, so a file another program writes
  appears on the next mount and not before; a live view needs the async resolution above.
- Any write reachable from a published bundle. `cfg.ephemeral` refuses the capability for 463's
  reason and the same refusal covers this.
