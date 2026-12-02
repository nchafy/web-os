// The PACKAGE FORMAT, as Debian's and not as this project's own.
//
// A `.deb` is an `ar` archive of three members in order — `debian-binary`, `control.tar`,
// `data.tar` — where the control tar carries a `control` file of RFC822 `Key: value` fields and the
// data tar carries the files with their modes, rooted at `/`. That is the whole of it, and both
// container formats are small enough to implement faithfully rather than approximate:
// `ar` is an 8-byte magic plus 60-byte ASCII member headers, and `ustar` is 512-byte headers with
// octal fields and a checksum.
//
// WHY NOT A FORMAT OF OUR OWN. web-os is meant to be a Linux system, so a package a reader
// installs should be a package, not a lookalike — the owner's rule, recorded in
// `docs/research/10-freedesktop-shell.md`. A real `ar x` and `tar xf` can open what this writes,
// and that is the test of whether the claim is true.
//
// PURE, AND THAT IS A STANDING CONSTRAINT RATHER THAN A STYLE. Nothing here reads a clock, touches
// a filesystem, or closes over a capability: a parser over bytes somebody else wrote is a fuzz
// target, and it is only a fuzz target while it runs in plain Node in milliseconds. The same
// argument `CLAUDE.md` makes for `src/fs/`. The caller supplies `now` for a writer, so a written
// archive is a function of its input.
//
// IT LIVES IN `src/libos/` because a package format is USERLAND's convention, like
// `FORMAT_BY_EXT` and `openerForPath` in `std.mjs`: the kernel knows nothing about packages, and a
// process may import this because it acquires no capability the kernel did not hand it.

const ENC = new TextEncoder();
const DEC = new TextDecoder();

/* ---- ar ---------------------------------------------------------------------------------------
   The outer container. `ar` is older than most things and its header is fixed-width ASCII, which
   is why a malformed one has to be caught field by field rather than by a length check.
   ---------------------------------------------------------------------------------------------- */

/** The global header every `ar` archive starts with. 8 bytes, and a `.deb` is an `ar`. */
export const AR_MAGIC = "!<arch>\n";

/** One member header: fixed-width ASCII, 60 bytes, in this order and these widths. */
const AR_FIELDS = [
  ["name", 16], ["mtime", 12], ["uid", 6], ["gid", 6], ["mode", 8], ["size", 10], ["magic", 2],
];
const AR_HEADER_BYTES = 60;

/** The two bytes that end every member header. A header without them is not a header, and that is
 *  the one cheap check that tells a truncated archive from a corrupt one. */
const AR_MAGIC_END = "`\n";

/** Thrown by every reader here, with a `code` a caller can branch on. One error type, because a
 *  caller that has to tell a thrown `TypeError` from a format refusal cannot. */
export class DebError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "DebError";
    this.code = code;
  }
}

const refuse = (code, message) => { throw new DebError(code, message); };

/**
 * Read an `ar` archive into `[{name, mode, mtime, bytes}]`.
 *
 * EVERY REFUSAL IS ITS OWN CODE, because "it is not a package" is not actionable and "the member
 * header at offset 1096 has no end magic" is.
 *
 * A MEMBER'S DATA IS PADDED TO AN EVEN LENGTH and the pad byte is NOT part of the member. Getting
 * that wrong shifts every subsequent header by one and the failure appears at the NEXT member,
 * which is why it is handled here once rather than by each caller.
 */
export function readAr(bytes) {
  if (!(bytes instanceof Uint8Array)) refuse("ENOTBYTES", "readAr wants a Uint8Array");
  if (bytes.length < AR_MAGIC.length) refuse("ESHORT", "shorter than the ar magic");
  if (DEC.decode(bytes.subarray(0, AR_MAGIC.length)) !== AR_MAGIC) {
    refuse("ENOTAR", "no ar magic: this is not an archive");
  }
  const out = [];
  let at = AR_MAGIC.length;
  while (at < bytes.length) {
    // A TRAILING NEWLINE IS NOT A MEMBER. Some writers end the file with one; stopping here rather
    // than refusing is what lets this read an archive `ar` itself produced.
    if (bytes.length - at < AR_HEADER_BYTES) {
      const rest = bytes.subarray(at);
      if (rest.every((b) => b === 0x0a || b === 0x20)) break;
      refuse("ETRUNC", `${bytes.length - at} trailing byte(s) are not a member header`);
    }
    const head = {};
    let off = at;
    for (const [field, width] of AR_FIELDS) {
      head[field] = DEC.decode(bytes.subarray(off, off + width));
      off += width;
    }
    if (head.magic !== AR_MAGIC_END) {
      refuse("EBADHDR", `member header at ${at} has no end magic`);
    }
    const size = Number.parseInt(head.size.trim(), 10);
    if (!Number.isFinite(size) || size < 0) {
      refuse("EBADSIZE", `member at ${at} has an unreadable size ${JSON.stringify(head.size)}`);
    }
    const start = at + AR_HEADER_BYTES;
    if (start + size > bytes.length) {
      refuse("ETRUNC", `member ${head.name.trim()} claims ${size} bytes and the archive ends`);
    }
    // GNU ar writes `name/`; the slash is a terminator and not part of the name.
    const name = head.name.trim().replace(/\/$/, "");
    const mode = Number.parseInt(head.mode.trim() || "0", 8);
    out.push({
      name,
      mode: Number.isFinite(mode) ? mode : 0,
      mtime: Number.parseInt(head.mtime.trim() || "0", 10) || 0,
      bytes: bytes.subarray(start, start + size),
    });
    at = start + size + (size % 2);     // the pad byte, which belongs to nobody
  }
  return out;
}

const pad = (s, n) => {
  const t = String(s);
  if (t.length > n) refuse("EFIELD", `${JSON.stringify(t)} does not fit ${n} ar header bytes`);
  return t + " ".repeat(n - t.length);
};

/**
 * Write an `ar` archive. `now` is the caller's, so the output is a function of the input.
 *
 * THE NAME CARRIES NO TRAILING SLASH, and this cost a bug. GNU `ar` appends `/` as a name
 * TERMINATOR, and a first draft here wrote `debian-binary/`. `readAr` strips a trailing slash — it
 * has to, to read GNU's output — so the round trip passed while BSD `ar` (macOS) read the member
 * as literally named `debian-binary/` and `ar x` then failed on every member. A codec wrong in the
 * same way twice round-trips perfectly, which is why `bench/m24-pkg/crosscheck.sh` hands the bytes
 * to a reader nobody here wrote. `dpkg-deb` emits plain space-padded names.
 */
export function writeAr(members, { now = 0 } = {}) {
  const parts = [ENC.encode(AR_MAGIC)];
  for (const m of members) {
    const head = pad(m.name, 16) + pad(m.mtime ?? now, 12) + pad(0, 6) + pad(0, 6)
      + pad((m.mode ?? 0o644).toString(8), 8) + pad(m.bytes.length, 10) + AR_MAGIC_END;
    parts.push(ENC.encode(head), m.bytes);
    if (m.bytes.length % 2) parts.push(ENC.encode("\n"));
  }
  return concat(parts);
}

/* ---- ustar ------------------------------------------------------------------------------------
   The inner container, and the one that carries the MODES — which is the field the installer
   actually needs, because a payload's execute bit is the package's to declare and not the
   installer's to guess (`bench/m24-pkg/probe.mjs`).
   ---------------------------------------------------------------------------------------------- */

const TAR_BLOCK = 512;
/** Where each field sits in a ustar header. Offsets, not a running cursor: a reader of this table
 *  can check it against the spec without adding up the ones above. */
const T = {
  name: [0, 100], mode: [100, 8], uid: [108, 8], gid: [116, 8], size: [124, 12],
  mtime: [136, 12], chksum: [148, 8], typeflag: [156, 1], linkname: [157, 100],
  magic: [257, 6], version: [263, 2], uname: [265, 32], gname: [297, 32], prefix: [345, 155],
};
export const TAR_FILE = "0";
export const TAR_DIR = "5";

const str = (b, [at, n]) => DEC.decode(b.subarray(at, at + n)).replace(/\0.*$/, "").trim();
const oct = (b, f) => {
  const s = str(b, f);
  if (s === "") return 0;
  const v = Number.parseInt(s, 8);
  if (!Number.isFinite(v)) refuse("EBADOCT", `${JSON.stringify(s)} is not an octal field`);
  return v;
};

/**
 * THE HEADER CHECKSUM, which is the only integrity field either container has.
 *
 * The sum of all 512 header bytes with the checksum field itself READ AS SPACES. That rule is why
 * it cannot be computed over the finished header, and why a writer has to blank the field first.
 */
function tarChecksum(block) {
  let sum = 0;
  for (let i = 0; i < TAR_BLOCK; i += 1) {
    const inChksum = i >= T.chksum[0] && i < T.chksum[0] + T.chksum[1];
    sum += inChksum ? 0x20 : block[i];
  }
  return sum;
}

/** Read a ustar archive into `[{name, mode, size, type, bytes}]`. */
export function readTar(bytes) {
  if (!(bytes instanceof Uint8Array)) refuse("ENOTBYTES", "readTar wants a Uint8Array");
  const out = [];
  let at = 0;
  while (at + TAR_BLOCK <= bytes.length) {
    const block = bytes.subarray(at, at + TAR_BLOCK);
    // TWO ZERO BLOCKS END AN ARCHIVE, and one is enough to stop on: a header of all zeroes has no
    // name and no checksum, so there is nothing else it could be.
    if (block.every((b) => b === 0)) break;
    const want = oct(block, T.chksum);
    const got = tarChecksum(block);
    if (want !== got) {
      refuse("EBADSUM", `tar header at ${at}: checksum ${want} but the bytes sum to ${got}`);
    }
    const magic = str(block, T.magic);
    if (magic !== "ustar") refuse("ENOTUSTAR", `tar header at ${at} is not ustar (${magic})`);
    const size = oct(block, T.size);
    const start = at + TAR_BLOCK;
    if (start + size > bytes.length) {
      refuse("ETRUNC", `tar member claims ${size} bytes and the archive ends`);
    }
    const prefix = str(block, T.prefix);
    const name = str(block, T.name);
    out.push({
      name: prefix ? `${prefix}/${name}` : name,
      mode: oct(block, T.mode),
      size,
      type: str(block, T.typeflag) || TAR_FILE,
      bytes: bytes.subarray(start, start + size),
    });
    at = start + Math.ceil(size / TAR_BLOCK) * TAR_BLOCK;
  }
  return out;
}

/**
 * Write one ustar field.
 *
 * A FIELD MAY BE FILLED TO ITS FULL WIDTH WITH NO TERMINATOR, which is ustar's own rule and not a
 * relaxation: `typeflag` is exactly one byte, and a 100-character `name` leaves no room for a NUL.
 * The octal fields above pass a value one short of the width so the zero already in the block
 * terminates them, which is why that is done at the call site and not here.
 */
const put = (block, [at, n], text) => {
  const b = ENC.encode(String(text));
  if (b.length > n) refuse("EFIELD", `${JSON.stringify(String(text))} does not fit ${n} bytes`);
  block.set(b, at);
};

/** Write a ustar archive. Directories (`TAR_DIR`) carry no data, which is what `size: 0` means. */
export function writeTar(entries, { now = 0 } = {}) {
  const parts = [];
  for (const e of entries) {
    const block = new Uint8Array(TAR_BLOCK);
    const type = e.type || TAR_FILE;
    const data = type === TAR_DIR ? new Uint8Array(0) : (e.bytes || new Uint8Array(0));
    // A LEADING SLASH IS STRIPPED, which is tar's own convention and the reason `dpkg` can unpack
    // a data tar relative to any root: the archive says `usr/bin/x`, never `/usr/bin/x`.
    put(block, T.name, String(e.name).replace(/^\/+/, ""));
    put(block, T.mode, (e.mode ?? 0o644).toString(8).padStart(7, "0"));
    put(block, T.uid, "0000000");
    put(block, T.gid, "0000000");
    put(block, T.size, data.length.toString(8).padStart(11, "0"));
    put(block, T.mtime, (e.mtime ?? now).toString(8).padStart(11, "0"));
    put(block, T.typeflag, type);
    block.set(ENC.encode("ustar\0"), T.magic[0]);
    block.set(ENC.encode("00"), T.version[0]);
    put(block, T.uname, "root");
    put(block, T.gname, "root");
    // THE CHECKSUM LAST, over the header with its own field blank — see `tarChecksum`.
    block.fill(0x20, T.chksum[0], T.chksum[0] + T.chksum[1]);
    const sum = tarChecksum(block);
    block.set(ENC.encode(`${sum.toString(8).padStart(6, "0")}\0 `), T.chksum[0]);
    parts.push(block);
    if (data.length) {
      const padded = new Uint8Array(Math.ceil(data.length / TAR_BLOCK) * TAR_BLOCK);
      padded.set(data);
      parts.push(padded);
    }
  }
  // TWO ZERO BLOCKS, which is how a tar ends. A reader that stops at the first is still correct;
  // a writer that omits them produces an archive GNU tar complains about.
  parts.push(new Uint8Array(TAR_BLOCK * 2));
  return concat(parts);
}

/* ---- the control stanza -----------------------------------------------------------------------
   RFC822-style `Key: value`, which is what a Debian `control` file and `/var/lib/dpkg/status` both
   are — one parser for those TWO, because they ARE one format.

   A `.desktop` ENTRY IS NOT THIS FORMAT, and the comment here said it was. Desktop entries are
   `Key=Value` under `[Group]` headers — INI-shaped — per the XDG Desktop Entry Specification, so
   they need a reader of their own. The two look alike in a listing and are not interchangeable;
   `bench/m24-pkg/codec.mjs`'s own clause is what caught the claim, by handing a desktop entry to
   `parseControl` and being refused.
   <http://specifications.freedesktop.org/desktop-entry/latest/>
   ---------------------------------------------------------------------------------------------- */

/** The fields `dpkg` requires of a binary package, and this installer does too. */
export const CONTROL_REQUIRED = Object.freeze(["Package", "Version", "Architecture"]);

/**
 * Parse one RFC822 stanza into an object.
 *
 * A CONTINUATION LINE STARTS WITH A SPACE and belongs to the field above it — that is how
 * `Description` carries more than one line, and dropping the rule silently truncates every long
 * description to its first line.
 */
export function parseControl(text) {
  const out = {};
  let last = "";
  for (const raw of String(text).split("\n")) {
    if (raw.trim() === "") continue;
    if (/^[ \t]/.test(raw)) {
      if (!last) refuse("EBADCTRL", "a continuation line with no field above it");
      out[last] += `\n${raw.trim()}`;
      continue;
    }
    const at = raw.indexOf(":");
    if (at <= 0) refuse("EBADCTRL", `${JSON.stringify(raw)} is not a Key: value line`);
    last = raw.slice(0, at).trim();
    out[last] = raw.slice(at + 1).trim();
  }
  return out;
}

/** Render a stanza. Field order is the caller's, because `dpkg` puts `Package` first and a reader
 *  of `status` expects it. */
export function formatControl(fields) {
  return `${Object.entries(fields)
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(([k, v]) => `${k}: ${String(v).split("\n").join("\n ")}`)
    .join("\n")}\n`;
}

/** Split a `status`-style file into stanzas. A BLANK LINE SEPARATES THEM, which is why
 *  `parseControl` skips blanks and this does not. */
export function parseStanzas(text) {
  return String(text).split(/\n[ \t]*\n/).map((s) => s.trim()).filter(Boolean)
    .map((s) => parseControl(s));
}

/* ---- the package --------------------------------------------------------------------------- */

/** What `debian-binary` holds. The format version, and `dpkg` refuses a major it does not know. */
export const DEB_VERSION = "2.0\n";

/**
 * Read a `.deb` into `{control, files}`.
 *
 * THE MEMBER ORDER IS PART OF THE FORMAT: `debian-binary` first, so a reader can refuse a version
 * it does not understand before it has parsed anything else. This checks the version and refuses a
 * different major rather than guessing.
 */
export function readDeb(bytes) {
  const members = readAr(bytes);
  const by = new Map(members.map((m) => [m.name, m]));
  const first = members[0];
  if (!first || first.name !== "debian-binary") {
    refuse("ENOTDEB", `first member is ${first ? first.name : "absent"}, not debian-binary`);
  }
  const version = DEC.decode(first.bytes).trim();
  if (!version.startsWith("2.")) {
    refuse("EBADVER", `package format ${version} is not 2.x`);
  }
  const ctl = by.get("control.tar");
  if (!ctl) refuse("ENOCTRL", "no control.tar member");
  const data = by.get("data.tar");
  if (!data) refuse("ENODATA", "no data.tar member");

  const ctlFiles = readTar(ctl.bytes);
  const controlFile = ctlFiles.find((f) => f.name === "control" || f.name === "./control");
  if (!controlFile) refuse("ENOCTRLFILE", "control.tar holds no control file");
  const control = parseControl(DEC.decode(controlFile.bytes));
  for (const field of CONTROL_REQUIRED) {
    if (!control[field]) refuse("EMISSINGFIELD", `control has no ${field} field`);
  }
  return {
    version,
    control,
    /** The payload, with its modes. Directories are dropped: the installer makes the parents it
     *  needs, and a package that shipped a directory entry for `/usr` would be asking to chmod a
     *  mount point. */
    files: readTar(data.bytes).filter((f) => f.type === TAR_FILE),
    controlFiles: ctlFiles,
  };
}

/** Build a `.deb`. `files` are `{name, mode, bytes}` with names relative to `/`. */
export function writeDeb({ control, files, now = 0 }) {
  for (const field of CONTROL_REQUIRED) {
    if (!control || !control[field]) refuse("EMISSINGFIELD", `control needs a ${field} field`);
  }
  const controlTar = writeTar(
    [{ name: "control", mode: 0o644, bytes: ENC.encode(formatControl(control)) }], { now },
  );
  const dataTar = writeTar(files.map((f) => ({ ...f, type: TAR_FILE })), { now });
  return writeAr([
    { name: "debian-binary", mode: 0o644, bytes: ENC.encode(DEB_VERSION) },
    { name: "control.tar", mode: 0o644, bytes: controlTar },
    { name: "data.tar", mode: 0o644, bytes: dataTar },
  ], { now });
}

function concat(parts) {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
