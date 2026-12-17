// `/proc`: the process table as files, REGENERATED PER READ AND NEVER CACHED. M3's negative
// control is a cached listing, which must make a killed pid linger in `ls /proc`.

import { DIR, FILE } from "../fs/vfs.mjs";
import { WEV_BYTES, MAX_INLINE, formatIdleText } from "../abi.mjs";
import { SynthFS, relParts } from "./synth.mjs";
import { RUNNING, SPAWNING, ZOMBIE, DEAD } from "./table.mjs";

const STATE_NAME = {
  [SPAWNING]: "spawning",
  [RUNNING]: "running",
  [ZOMBIE]: "zombie",
  [DEAD]: "dead",
};

/** `/proc/fsstat`'s blob table header. One definition, read by the renderer and by the arithmetic
 *  that prices the table's room. */
const FSSTAT_TABLE_HEAD = "ino\tgen\tsize\tblob";

/**
 * The widest blob row this renderer can emit, as a row it actually builds rather than a sum of
 * guessed field widths — `src/kernel/devfs.mjs`'s `TRACE_ROW_MAX` and the measurement that forced
 * that shape (two independent derivations that added up widths were both wrong).
 *
 * Every field is bounded by what the record can hold and not by what this volume holds today. An
 * inode number, a generation and a size are all unbounded safe integers, so each is priced at
 * `MAX_SAFE_INTEGER`; a bound that tracks the current contents is not a bound. The blob name is
 * `ino.gen`, so it is priced as both at once.
 */
const FSSTAT_BLOB_ROW_MAX = [
  Number.MAX_SAFE_INTEGER,
  Number.MAX_SAFE_INTEGER,
  Number.MAX_SAFE_INTEGER,
  `${Number.MAX_SAFE_INTEGER}.${Number.MAX_SAFE_INTEGER}`,
].join("\t").length + 1;

/** `/proc/<pid>`'s children. `fd` is a directory and is handled separately, its children not being
 *  a fixed set. */
const PID_FILES = {
  /** One `key: value` line per fact, as Linux's own `status` is, so `grep` needs no parser. */
  status: (slot) => [
    `pid:\t${slot.pid}`,
    `ppid:\t${slot.ppid}`,
    `pgid:\t${slot.pgid}`,
    `sid:\t${slot.sid}`,
    `state:\t${STATE_NAME[slot.state] ?? slot.state}`,
    `uid:\t${slot.uid}`,
    `gid:\t${slot.gid}`,
    // Unsigned, because CAP_ALL is -1 as an i32 and "caps: -1" does not read as every bit set.
    `caps:\t0x${(slot.caps >>> 0).toString(16)}`,
    `fds:\t${countFds(slot)}`,
    `calls:\t${slot.calls}`,
    `replies:\t${slot.replies}`,
    /* WHAT A TASK MANAGER READS, and why these three and not a CPU percentage. There is no
     * scheduler here — a process is a Worker and the browser decides when it runs — so the kernel
     * publishes the time IT spent on this process's calls, and the bytes that crossed `read` and
     * `write`. Real, attributable, and named for what they are (`Slot.serviceMs`).
     *
     * ROUNDED TO 3 DECIMALS: `performance.now()` is sub-microsecond and a status file with
     * seventeen significant figures in it is a file nobody can read. */
    `kernelms:\t${slot.serviceMs.toFixed(3)}`,
    `readbytes:\t${slot.readBytes}`,
    `writebytes:\t${slot.writeBytes}`,
    // THE CALL THIS PROCESS IS PARKED IN, or -1. `state` is `running` for everything that is not a
    // zombie, so without this "blocked in `read`" is indistinguishable from "has not exited".
    // `calls` minus `replies` gives the DEPTH; this gives the IDENTITY.
    `syscall:\t${slot.inflight ? slot.inflight.nr : -1}`,
    `errors:\t${slot.errors}`,
    // Meaningful only for a zombie, printed always: a field that appears and disappears is one
    // every reader has to branch on.
    `exitkind:\t${slot.exitKind}`,
    `exitvalue:\t${slot.exitValue}`,
    "",
  ].join("\n"),

  /** NUL-terminated like Linux's, so a later `argv` is more entries rather than a format change. */
  cmdline: (slot) => `${slot.cmdline || ""}\0`,

  /** A plain file holding the path, where Linux has a symlink: `SynthFS` refuses to grow symlinks
   *  it cannot resolve (see its `lstat`). */
  cwd: (slot) => `${slot.cwd}\n`,

  /**
   * `NAME=VALUE\0` per entry, NUL-SEPARATED AS LINUX'S IS — not newline-separated, because a
   * value may legally contain a newline and could then not be told from the next entry.
   */
  environ: (slot) => {
    let out = "";
    for (const [name, value] of slot.env) out += `${name}=${value}\0`;
    return out;
  },
};

/**
 * `/proc/<pid>/win/<winid>`: one window as facts. The DIRECTORY IS NAMED BY WINID AND NOT BY FD,
 * which `PLAN.md` §5 specifies and which is the only choice that works: a window may be held on
 * several fds through `dup`, and an owner in another process names the winid and has no fd for it
 * at all. The fds that reach it are published as a field, so the mapping is still readable.
 *
 * THREE UNITS APPEAR HERE AND EACH IS LABELLED. `box:` is CSS px, the frame's own unit;
 * `surface:` and `client:` are DEVICE px, the unit `win_surface` takes and `SURFACE_MAX_PX`
 * bounds; `cells:` is cells. Two unlabelled integers in two units is the defect M16 is about, and
 * `dpr:` is the factor between the first two.
 *
 * `mgr` IS THE WinMgr, FOR THE RATIO ALONE — it is a display fact and not a window's, so it cannot
 * come off `win`, and this function closes over nothing. The caller resolves `win` through
 * `winOf`, which returns null whenever `ctx.wins()` does, so `mgr` is non-null wherever this runs.
 */
function winLines(win, slot, mgr) {
  const fds = [];
  slot.fds.fds.forEach((d, i) => {
    if (d && d.win === win) fds.push(i);
  });
  return [
    `win:\t${win.id}`,
    `pid:\t${win.pid}`,
    `fds:\t${fds.join(",")}`,
    `title:\t${win.title}`,
    `owner:\t${win.owner}`,
    `children:\t${win.children.join(",")}`,
    `box:\t${win.box.x},${win.box.y},${win.box.w},${win.box.h}`,
    `cells:\t${win.cols}x${win.rows}`,
    // THE GRANTED SURFACE AND THE MEASURED CLIENT BOX, both DEVICE px, with the ratio that
    // relates them to `box:` above. A process MUST be able to read back the geometry it was
    // granted in the unit it was granted in, without waiting for an event — and `-` against
    // `-1x-1` is the difference between a window that asked for no surface and one whose box has
    // not been measured yet.
    `surface:\t${win.surface ? `${win.surface.w}x${win.surface.h}` : "-"}`,
    `client:\t${win.clientW}x${win.clientH}`,
    `dpr:\t${mgr.dpr}`,
    `attached:\t${win.attached ? 1 : 0}`,
    `destroyed:\t${win.destroyed ? 1 : 0}`,
    `opens:\t${win.opens}`,
    // The queue depth, its overflow and the detector's clock. A window that stopped being read
    // raises no error — a parked reader is a legitimate state — so these three are the only way to
    // tell a working window from a wedged one.
    `pending:\t${win.events.length / WEV_BYTES}`,
    `dropped:\t${win.stats.dropped}`,
    // Client events REPLACED at the tail instead of appended, and wheel notches SUMMED
    // into it. BESIDE `dropped:` because it is the overflow `dropped` cannot see: coalescing keeps
    // the ring drained, so a full ring never happens and a broken merge would move nothing here.
    // It counts records MERGED, so `queued:` below stays the count of events OFFERED — a coalesced
    // 300-notch stream reads `queued: 1`, `coalesced: 299`, `dropped: 0`, and an appending one
    // reads 300 / 0 / 44.
    `coalesced:\t${win.stats.coalesced}`,
    `parked:\t${win.waitingReaders.length}`,
    `level:\t${win.level}`,
    // Input a modal blocked, so a program whose keys stopped arriving can tell that from a
    // keyboard that stopped working (constraint 226).
    `scope:\t${win.scope}`,
    `mode:\t${win.mode}`,
    `suppressed:\t${win.stats.suppressed}`,
    // The cursor this window asked for, as a `WCUR_*` number — the page's CSS keyword is
    // `WCUR_CSS[cursor]` and is not published, because the number is what the ABI defines.
    `cursor:\t${win.cursor}`,
    // `WPTR_LEAVE` records OFFERED to this window, BESIDE `suppressed:` because they are the
    // pair that says what a modal did: a leave is the one input record suppression exempts, so a
    // leave that reached a blocked window moves this and not that (see `WinMgr.feed`).
    `leaves:\t${win.stats.leaves}`,
    `stalems:\t${Math.round(win.staleMs())}`,
    `queued:\t${win.stats.queued}`,
    `delivered:\t${win.stats.delivered}`,
    `cellbytes:\t${win.stats.cellBytes}`,
    "",
  ].join("\n");
}

function countFds(slot) {
  let n = 0;
  for (const d of slot.fds.fds) if (d) n += 1;
  return n;
}

/** Every open fd number on a slot, ascending. */
function fdNumbers(slot) {
  const out = [];
  slot.fds.fds.forEach((d, i) => {
    if (d) out.push(i);
  });
  return out;
}

/** A line of facts, not Linux's symlink: an fd on a pipe or a window has no path to point at. */
function fdLine(d) {
  const parts = [`kind:\t${d.kind}`, `refs:\t${d.refs}`];
  // THE ONE FIELD THAT JOINS THE TWO NAMESPACES: an fd on a window names its winid, so
  // `/proc/<pid>/fd/4` and `/proc/<pid>/win/<winid>` can be read against each other.
  if (d.win !== undefined) parts.push(`win:\t${d.win.id}`);
  /* And the fields that join two processes, which is the same move one namespace over.
   *
   * `kind:` says a process is on a pipe; it does not say which, and the two ends of one pipe live
   * in two processes' fd tables. So a parked reader and a parked writer are two unrelated readings
   * until something names the pipe they share — which is what Linux's `pipe:[inode]` is for
   * (proc(5)), and what `lsof` joins pipe ends by. The same holds for a pty's master and slave,
   * where Linux names the pair `/dev/pts/N`. The id is the kernel object's own
   * (`src/kernel/pipe.mjs`, `src/kernel/pty.mjs`), monotonic and never reused.
   *
   * It adds no capability. The number is opaque: there is no call that takes it, and a process can
   * already read every fd row under every pid. What it adds is the ability to say "these two are
   * blocked on each other" instead of "these two are blocked". */
  if (d.pipe !== undefined) parts.push(`pipe:\t${d.pipe.id}`);
  if (d.pty !== undefined) parts.push(`pty:\t${d.pty.id}`);
  if (d.ino !== undefined) parts.push(`ino:\t${d.ino}`);
  if (d.type !== undefined) parts.push(`type:\t${d.type}`);
  if (d.pos !== undefined) parts.push(`pos:\t${d.pos}`);
  if (d.flags !== undefined) parts.push(`flags:\t0x${(d.flags >>> 0).toString(16)}`);
  return `${parts.join("\n")}\n`;
}

/** `ctx.table` and `ctx.mounts` are getters, called per read and never captured. */
export function makeProcFS(ctx) {
  // A ZOMBIE still has a row: unreaped, its pid is still its parent's handle.
  const slotOf = (pid) => {
    const t = ctx.table();
    return t ? t.get(pid) : undefined;
  };

  /** A window of this process, by winid. The pid check is what keeps `/proc/<a>/win/<n>` from
   *  reading a window belonging to process <b>: the winid space is global, and a path that ignored
   *  the pid would make every window readable under every process. */
  const winOf = (id, pid) => {
    const mgr = ctx.wins();
    if (!mgr) return null;
    const win = mgr.get(id);
    return win && !win.destroyed && win.pid === pid ? win : null;
  };

  const winIds = (pid) => {
    const mgr = ctx.wins();
    return mgr ? mgr.ofPid(pid).map((w) => w.id) : [];
  };

  /** M3's FIRST NEGATIVE CONTROL, and the one deliberate cache here: `ctx.cache` is false in every
   *  real boot and the kernel refuses to set it without bench=1. */
  let cached = null;
  const livePids = () => {
    const t = ctx.table();
    if (!t) return [];
    if (ctx.cache) {
      if (cached === null) cached = [...t.live].map((s) => s.pid).sort((a, b) => a - b);
      return cached;
    }
    return [...t.live].map((s) => s.pid).sort((a, b) => a - b);
  };

  /**
   * `/proc/dataobj`: every live data object, the clipboard slot, the drag session and the drops
   * nobody has collected. REGENERATED PER READ like everything else here.
   *
   * IT IS NOT UNDER A PID, and that is the point: the clipboard outlives the process that filled it
   * and a drag outlives the process that started it, so a file under `/proc/<pid>` could not name
   * either once its creator was reaped (constraint 241). The CREATOR is a column instead.
   */
  const dataText = () => {
    const mgr = ctx.data ? ctx.data() : null;
    if (!mgr) return "";
    const r = mgr.report();
    const lines = [
      `objects:\t${r.rows}`,
      `bytes:\t${r.bytes}`,
      `clipboard:\t${r.clipboard ? `${r.clipboard.obj} ${r.clipboard.formats.join(",")}` : "-"}`,
      `drag:\t${r.drag ? `obj ${r.drag.obj} from win ${r.drag.win} over win ${r.drag.target}` : "-"}`,
      `pending:\t${r.pending.map((x) => `win ${x.win}=obj ${x.obj}`).join(" ") || "-"}`,
      `copies:\t${r.copies}`,
      `pastes:\t${r.pastes}`,
      `drops:\t${r.drops}`,
      // A TAB-SEPARATED ROW PER OBJECT, so `grep` and `cut` work on it and no reader needs a
      // parser — which is the rule `/proc/<pid>/status` is written to.
      "",
      "obj\tpid\trefs\tbytes\tsealed\tformats",
    ];
    for (const o of r.objects) {
      lines.push([o.id, o.pid, o.refs, o.bytes, o.sealed ? 1 : 0, o.names.join(",")].join("\t"));
    }
    lines.push("");
    return lines.join("\n");
  };

  /**
   * `/proc/idle`: how long since a reader last did anything, and how many times they have.
   *
   * IT IS NOT UNDER A PID, for `/proc/dataobj`'s reason: idleness is a property of the DESKTOP and
   * not of any one process. The program that reads it — `/usr/bin/screensaver` — is the least
   * interesting process on the system with respect to it, and a file under its own pid would say
   * nothing about the reader.
   *
   * THE RENDERING IS `formatIdleText`'s AND THE READING IS `WinMgr`'s, and the split is the rule the
   * rest of this file follows: the kernel edge reads the live object's own fields and a pure codec
   * in `src/abi.mjs` turns them into bytes. One grammar, two sides, neither deriving from the other
   * — `parseIdleText` is the declared inverse and `selfTest` asserts the pair at module load.
   *
   * NO WINDOW MANAGER MEANS NO FILE, and not a zero. A kernel booted without one has taken no
   * reading at all, and `idlems: 0` there would say a reader had just touched a desktop that does
   * not exist — which is the direction that holds a saver off for ever rather than bringing one up
   * wrongly, and so is the quiet failure (constraints 353, 354).
   */
  const idleText = () => {
    /* `ctx.wins ?` AND NOT `ctx.wins()`, which is `ctx.data`'s and `ctx.fs`'s own shape here and is
     * load-bearing rather than defensive: `SynthFS.listRel` calls `lookup` on EVERY child to learn
     * its type, so a bare `ls /proc` renders this file — and `bench/fs-observe/probe.mjs` builds a
     * ctx with no window manager at all, because the filesystem is its subject. Written as a call,
     * a plain `ls /proc` threw `ctx.wins is not a function` and took that probe to zero clauses,
     * which `scripts/check_probes.py` is the gate for. The three sibling getters that ARE written
     * bare (`table`, `mounts`, `wins` elsewhere in this file) are reached only under a pid. */
    const mgr = ctx.wins ? ctx.wins() : null;
    return mgr ? formatIdleText(mgr.idleReport()) : "";
  };

  /** `/proc/mounts`: the mount table, one row per line. */
  const mountsText = () => {
    const m = ctx.mounts();
    if (!m) return "";
    return `${m.rows().map((r) => [
      r.type, r.path, r.readOnly ? "ro" : "rw", `dev=${r.dev}`,
    ].join("\t")).join("\n")}\n`;
  };

  /**
   * `/proc/fsstat`: The durable volume's own state — the superblock, the journal and the blob map.
   * Regenerated per read like everything else here.
   *
   * It exists because nothing published any of it. `src/fs/superblock.mjs` and
   * `src/fs/journal.mjs` hold the generation, the record sequence and the replay's verdict, and
   * `src/fs/` is pure — a codec that reached for storage inside its parse path would break
   * `scripts/fsfuzz.py`'s gate, which is the whole reason replay is fuzzable. So the publishing
   * happens here, at the kernel edge, by reading `Store`'s own fields. `fsState()` in
   * `src/kernel/kernel.mjs` is the page's renderer of the same source and this is the process's;
   * neither derives from the other, and both read `Store`.
   *
   * What it refuses to publish, with the reason beside each:
   *
   *   `store`/`storeWhy` — which device the volume is on. Constraint 364 makes that field data for
   *   a gate and nothing else, by instruction: a desktop on OPFS and a desktop on the ramdisk are
   *   the same picture, and a reader is not asked to care which they got. Publishing it here would
   *   put it one `cat` from a window.
   *
   *   An fsck problem's `why` — each is a paragraph (`src/fs/fsck.mjs`), and `key:\tvalue` has no
   *   room for one. `bootproblems` counts them and `bootproblemkinds` names their `what`, so a
   *   read-only volume says how many things are wrong and what kind; the texts stay in the boot
   *   report the page renders.
   *
   * Two tenses, and the prefix is the whole rule. A key beginning `boot` is what this boot found
   * on disk and cannot change while the kernel runs; every other key is now. The pair
   * `bootinodes`/`inodes` is the sharpest case — fsck compares exactly those two to find a torn
   * commit — and two unprefixed names for them would have made that comparison unreadable.
   *
   * `groups` is first and names the halves that are present, so "the kernel had no reading" is
   * distinguishable from "the reader failed to parse". A key absent from a group that is present
   * means the kernel had no reading for that key alone. Absent and zero are different claims
   * (constraints 353, 354), so neither is ever written as the other.
   *
   * The cost is paid on a bare `ls` too, and that is inherited rather than new: `SynthFS.listRel`
   * calls `lookup` on every child to learn its type, so listing `/proc` builds this whole string —
   * `blobNames()` included, which is O(inodes) — to read one field off it. `/dev/trace` has the
   * same shape and renders the entire ring for an `ls /dev` (`src/kernel/synth.mjs`' `#info`
   * docstring is where that was first written down). Closing it means giving a row a cheap type,
   * which is a change to `SynthFS` and not to this file.
   */
  const fsstatText = () => {
    const state = ctx.fs ? ctx.fs() : null;
    const groups = [];
    const lines = [];
    /** One line, with every tab and newline flattened: this file's format is `key:\tvalue`, so a
     *  value carrying either would be read as a second field or a second line. */
    const put = (key, value) => lines.push(`${key}:\t${String(value).replace(/[\t\r\n]+/g, " ")}`);
    const flag = (v) => (v ? 1 : 0);

    if (!state) {
      // No source at all. `groups` is empty rather than absent, because a reader that found no
      // `groups` line could not tell this file from one it failed to read.
      return `groups:\t\nmounted:\t0\nwhy:\tthe kernel published no filesystem state\n`;
    }
    const store = state.store || null;

    groups.push("volume");
    const root = ctx.mounts && ctx.mounts() ? ctx.mounts().root : null;
    // Which mount this file is about, as a path and not as a type. It is the only durable mount —
    // `MountTable.add` asserts the root is OPFS and sets `durable` from that — so a reader of
    // `/proc/mounts` can join the two tables on this one field instead of restating the type test.
    put("volume", root ? root.path : "-");
    put("mounted", flag(store));
    put("notes", state.notes | 0);
    if (state.why) put("why", state.why);
    if (store) {
      put("mode", store.mode);
      put("readonly", flag(store.readOnly));
      put("generation", String(store.generation));
      put("slot", store.slot);

      groups.push("journal");
      put("journalfirstseq", String(store.journalFirstSeq));
      put("seq", String(store.seq));
      /* How many records a crash would replay right now. Subtracted here and not in a reader: the
       * two sequences are BigInt and the difference is the one figure that answers "what has not
       * been folded into a snapshot yet", so a program computing it would own arithmetic over a
       * pair of 64-bit counters it has no other use for. */
      put("records", String(store.seq - store.journalFirstSeq));
      // Whether the newest records are flushed. `false` here is what makes a write survive; `true`
      // means the journal holds appended bytes the platform has not been asked to persist yet
      // (constraint 23 — `fsync`, snapshot and idle are the flush points).
      put("dirty", flag(store.dirty));
      put("appends", store.stats.journalAppends);
      put("flushes", store.stats.journalFlushes);
      put("burns", store.stats.journalBurns);
      put("snapshots", store.stats.snapshots);
      put("blobwrites", store.stats.blobWrites);
      put("blobflushes", store.stats.blobFlushes);
      put("casrefusals", store.stats.casRefusals);

      if (store.vfs) {
        groups.push("tree");
        const counted = store.vfs.stats();
        put("inodes", counted.inodes);
        put("dirs", counted.dirs);
        put("files", counted.files);
        put("links", counted.links);
        put("bytes", counted.bytes);
        put("nextino", counted.nextIno);
      }

      const report = store.report || null;
      if (report) {
        groups.push("boot");
        put("bootmountable", report.mountable);
        if (report.lock) put("bootlock", flag(report.lock.ok));
        const sb = report.superblock;
        if (sb && sb.ok) {
          put("bootgeneration", sb.generation);
          put("bootslot", sb.chose);
          put("bootslotsvalid", sb.validSlots);
          put("bootslots", sb.of);
          // Three ways a slot is not usable, kept apart because they are three volumes. `fsck`
          // separates them for that reason: a young filesystem has absent slots and is healthy.
          if (sb.damagedSlots !== undefined) put("bootslotsdamaged", sb.damagedSlots);
          if (sb.absentSlots !== undefined) put("bootslotsabsent", sb.absentSlots);
          if (sb.unreadableSlots !== undefined) put("bootslotsunreadable", sb.unreadableSlots);
          if (sb.super) {
            // The superblock's own counts, which are a second independent record of `inodes` and
            // `nextino` above. `fsck` compares exactly these pairs, and a mismatch means one of
            // the two writes did not land — which is why both are published rather than reconciled.
            put("bootinodes", sb.super.inodeCount);
            put("bootnextino", sb.super.nextIno);
            put("bootmajor", sb.super.major);
            put("bootminor", sb.super.minor);
          }
        }
        const jr = report.journal;
        if (jr) {
          put("bootjournalbytes", jr.bytes);
          put("bootrecords", jr.records);
          put("bootapplied", jr.applied);
          put("bootdiscarded", jr.discardedBytes);
          put("bootconsumed", jr.consumed);
          /* `-` means replay reached the end of the journal, and a word means it stopped there and
           * the tail was discarded (`src/fs/journal.mjs`'s `REFUSE` names, or `seq-gap`). It is a
           * reason and never a boolean, because "it stopped" and "it stopped because the CRC did
           * not match" are different findings and the second is the one that names the layer. */
          put("bootstopped", jr.stopped === null ? "-" : jr.stopped);
          if (jr.stopped !== null) put("bootstoppedat", jr.stoppedAt);
        }
        const problems = Array.isArray(report.problems) ? report.problems : [];
        put("bootproblems", problems.length);
        const kinds = [...new Set(problems.map((p) => p.what))];
        put("bootproblemkinds", kinds.length ? kinds.join(",") : "-");
      }
    }

    /* The blob map: one row per committed generation, which is where a file's bytes actually are.
     *
     * It is the one part of this file that can be truncated, so it carries its own census. The
     * limit is derived from `MAX_INLINE`, the header this read actually produced, and a worst-case
     * row — never chosen, for `TRACE_RENDER_LIMIT`'s reason (constraint 352): a smaller number is
     * a reader's loss and nothing else. It is published, so a reader reads the bound it was given
     * instead of believing one.
     *
     * Sorted by inode, because `blobNames` walks a Map whose order is the image's, and two reads of
     * a growing volume must agree about which rows the limit kept.
     */
    let table = "";
    if (store && store.vfs) {
      groups.push("blobs");
      const all = store.vfs.blobNames().sort((a, b) => a.ino - b.ino);
      const head = `${lines.join("\n")}\n`;
      const room = MAX_INLINE - head.length - FSSTAT_TABLE_HEAD.length - 2;
      const limit = Math.max(0, Math.floor(room / FSSTAT_BLOB_ROW_MAX));
      const shown = all.slice(0, limit);
      put("blobs", all.length);
      put("blobsshown", shown.length);
      put("blobslimit", limit);
      /* `ino`, `gen` and `blob` together, and the redundancy is deliberate. `blob` is
       * `src/fs/vfs.mjs`'s own `blobName` output — the name the flat directory really uses — and
       * the two integers are published beside it so a program draws the parts without taking the
       * composite apart. A reader that built `${ino}.${gen}` itself would be a second copy of that
       * format living in userland. */
      table = `\n${FSSTAT_TABLE_HEAD}\n${shown.map((b) => [b.ino, b.gen, b.size, b.name]
        .join("\t")).join("\n")}${shown.length ? "\n" : ""}`;
    }

    return `groups:\t${groups.join(" ")}\n${lines.join("\n")}\n${table}`;
  };

  const lookup = (rel) => {
    const parts = relParts(rel);

    if (parts.length === 0) return { type: DIR };
    if (parts.length === 1 && parts[0] === "fsstat") {
      // A write, a snapshot and a journal flush all move it, so a published size would go stale.
      return { type: FILE, content: fsstatText(), volatile: true };
    }
    if (parts.length === 1 && parts[0] === "mounts") {
      // A mount can be added or removed, so a published size would go stale.
      return { type: FILE, content: mountsText(), volatile: true };
    }
    if (parts.length === 1 && parts[0] === "dataobj") {
      return { type: FILE, content: dataText(), volatile: true };
    }
    /* `volatile` LIKE EVERY OTHER ROW HERE, and here it is not a formality: `idlems` moves with the
     * CLOCK rather than with an event, so it is the one file in this filesystem whose bytes differ
     * between two reads with nothing at all having happened in between. A published size would be
     * wrong the moment the digits gained a place. */
    if (parts.length === 1 && parts[0] === "idle") {
      return { type: FILE, content: idleText(), volatile: true };
    }

    // A non-numeric first component is ENOENT, not a parse error.
    const pid = pidOf(parts[0]);
    if (pid === null) return null;
    const slot = slotOf(pid);
    if (!slot) return null;

    if (parts.length === 1) return { type: DIR };

    // `/proc/<pid>/win` and `/proc/<pid>/win/<winid>`. A DESTROYED window is not listed and is not
    // openable: its fd still answers -EHOSTGONE, which is the fd's business, and a directory entry
    // for a window that is gone would be a window the page no longer has a frame for.
    if (parts[1] === "win") {
      if (parts.length === 2) return { type: DIR };
      if (parts.length === 3) {
        const id = pidOf(parts[2]);
        if (id === null) return null;
        const win = winOf(id, pid);
        if (!win) return null;
        return { type: FILE, content: winLines(win, slot, ctx.wins()), volatile: true };
      }
      return null;
    }

    if (parts[1] === "fd") {
      if (parts.length === 2) return { type: DIR };
      if (parts.length === 3) {
        const n = pidOf(parts[2]);
        if (n === null) return null;
        const d = slot.fds.get(n);
        if (!d) return null;
        return { type: FILE, content: fdLine(d), volatile: true };
      }
      return null;
    }

    if (parts.length === 2 && Object.prototype.hasOwnProperty.call(PID_FILES, parts[1])) {
      return { type: FILE, content: PID_FILES[parts[1]](slot), volatile: true };
    }
    return null;
  };

  const list = (rel) => {
    const parts = relParts(rel);
    if (parts.length === 0) {
      return [...livePids().map(String), "dataobj", "fsstat", "idle", "mounts"];
    }
    const pid = pidOf(parts[0]);
    if (pid === null) return null;
    const slot = slotOf(pid);
    if (!slot) return null;
    if (parts.length === 1) return [...Object.keys(PID_FILES), "fd", "win"];
    if (parts.length === 2 && parts[1] === "fd") return fdNumbers(slot).map(String);
    if (parts.length === 2 && parts[1] === "win") return winIds(pid).map(String);
    return null;
  };

  return new SynthFS({ name: "proc", lookup, list, mutErrno: "EROFS" });
}

/** Strict on purpose: `Number("7 ")` and `parseInt("7x")` are both 7, and either would make
 *  `/proc/7x/status` an alias for `/proc/7/status`. */
function pidOf(text) {
  if (!/^(0|[1-9][0-9]*)$/.test(text)) return null;
  const n = Number(text);
  return Number.isSafeInteger(n) ? n : null;
}
