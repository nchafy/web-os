// IS WHAT WE WRITE A `.deb`, OR A LOOKALIKE?
//
//    node bench/m24-pkg/codec.mjs
//    node bench/m24-pkg/codec.mjs --control   # ...and the mutations that MUST be refused
//
// `src/libos/deb.mjs` claims to read and write Debian's own container rather than a format of this
// project's. A round trip cannot establish that — a codec that is wrong in the same way twice
// round-trips perfectly. So two things are asserted here:
//
//   1  THE ROUND TRIP, including the MODES, because the mode is the field the installer needs and
//      the one a reader cannot see.
//   2  EVERY REFUSAL, SEPARATELY AND BY NAME. A single "it refused" passes for a parser that
//      refused for the wrong reason, which is the rule M3's `truncate` was caught by.
//
// AND THE REAL TEST IS NOT HERE. `bench/m24-pkg/crosscheck.sh` hands the written archive to the
// system's own `ar` and `tar`; if those can list it, the claim holds. This file is the half that
// runs with no external tool.

import {
  readAr, writeAr, readTar, writeTar, readDeb, writeDeb,
  parseControl, formatControl, parseStanzas, DebError, TAR_DIR,
} from "../../src/libos/deb.mjs";

const ENC = new TextEncoder();
const DEC = new TextDecoder();
const clauses = [];
const add = (tag, ok, why) => { clauses.push({ tag, ok: Boolean(ok), why: String(why) }); };

/** A refusal's CODE, or "" if it did not refuse. */
function refusal(fn) {
  try {
    fn();
    return "";
  } catch (e) {
    if (e instanceof DebError) return e.code;
    return `threw ${e.name}: ${e.message}`;
  }
}

const CONTROL = {
  Package: "hello",
  Version: "1.0-1",
  Architecture: "wasm32",
  Maintainer: "web-os",
  Description: "a program that says hello\nand a second line, to prove continuations survive",
};

const FILES = [
  { name: "usr/bin/hello", mode: 0o755, bytes: ENC.encode("#!/bin/sh\necho hello\n") },
  { name: "usr/share/applications/hello.desktop", mode: 0o644,
    bytes: ENC.encode("[Desktop Entry]\nType=Application\nName=Hello\nExec=hello\n") },
];

function main(control) {
  /* ---- ar ---------------------------------------------------------------------------------- */
  const ar = writeAr([
    { name: "a", mode: 0o644, bytes: ENC.encode("one") },        // ODD length: the pad byte
    { name: "b", mode: 0o755, bytes: ENC.encode("four") },       // even: no pad
  ]);
  const back = readAr(ar);
  add("ar round-trips two members", back.length === 2, `read ${back.length} member(s)`);
  add("and an ODD-length member does not shift the next header",
      back[1] && back[1].name === "b" && DEC.decode(back[1].bytes) === "four",
      `member 2 is ${back[1] && back[1].name}=${back[1] && DEC.decode(back[1].bytes)}`);
  add("and ar carries the mode", back[1] && back[1].mode === 0o755,
      `mode 0o${back[1] ? back[1].mode.toString(8) : "?"}`);

  // LONG ENOUGH TO REACH THE MAGIC CHECK. `"nope"` is four bytes, so the length check fired first
  // and this clause read ESHORT — both refusals are right, and asserting one needs an input that
  // gets past the other. Two refusals, two clauses.
  add("ar refuses bytes that are long enough but are not an archive",
      refusal(() => readAr(ENC.encode("not-an-archive"))) === "ENOTAR",
      refusal(() => readAr(ENC.encode("not-an-archive"))));
  add("ar refuses bytes shorter than its own magic",
      refusal(() => readAr(ENC.encode("nope"))) === "ESHORT",
      refusal(() => readAr(ENC.encode("nope"))));
  add("ar refuses a truncated member",
      refusal(() => readAr(ar.subarray(0, ar.length - 2))) === "ETRUNC",
      refusal(() => readAr(ar.subarray(0, ar.length - 2))));
  add("ar refuses a header with no end magic", (() => {
    const bad = ar.slice();
    bad[8 + 58] = 0x20;                 // blank the first byte of the `\n` magic
    return refusal(() => readAr(bad)) === "EBADHDR";
  })(), "a blanked end magic");
  add("ar refuses a non-Uint8Array", refusal(() => readAr("string")) === "ENOTBYTES",
      refusal(() => readAr("string")));

  /* ---- ustar ------------------------------------------------------------------------------- */
  const tar = writeTar([
    { name: "dir", mode: 0o755, type: TAR_DIR },
    { name: "dir/f", mode: 0o600, bytes: ENC.encode("x".repeat(513)) },  // spans two blocks
  ]);
  const tback = readTar(tar);
  add("tar round-trips a directory and a file", tback.length === 2,
      `read ${tback.length} entr(y/ies)`);
  add("and a member spanning two blocks keeps its length",
      tback[1] && tback[1].bytes.length === 513, `length ${tback[1] && tback[1].bytes.length}`);
  add("and tar carries the mode the installer needs",
      tback[1] && tback[1].mode === 0o600, `mode 0o${tback[1] ? tback[1].mode.toString(8) : "?"}`);
  add("and a leading slash is stripped, so a data tar is relocatable", (() => {
    const t = readTar(writeTar([{ name: "/usr/bin/x", mode: 0o755, bytes: ENC.encode("y") }]));
    return t[0] && t[0].name === "usr/bin/x";
  })(), "wrote /usr/bin/x");

  add("tar refuses a bad checksum", (() => {
    const bad = tar.slice();
    bad[0] = bad[0] === 0x64 ? 0x65 : 0x64;   // change the name, leave the checksum
    return refusal(() => readTar(bad)) === "EBADSUM";
  })(), "a changed name with the old checksum");
  add("tar refuses a header that is not ustar", (() => {
    const bad = tar.slice();
    bad.set(ENC.encode("xxxxx\0"), 257);
    // The magic is inside the checksummed region, so the checksum fires first. Recompute it so
    // THIS clause is about the magic and not about the sum -- otherwise it asserts EBADSUM twice.
    let sum = 0;
    for (let i = 0; i < 512; i += 1) sum += (i >= 148 && i < 156) ? 0x20 : bad[i];
    bad.set(ENC.encode(`${sum.toString(8).padStart(6, "0")}\0 `), 148);
    return refusal(() => readTar(bad)) === "ENOTUSTAR";
  })(), "a non-ustar magic with a correct checksum");

  /* ---- the control stanza ------------------------------------------------------------------ */
  const ctl = parseControl(formatControl(CONTROL));
  add("a control stanza round-trips", ctl.Package === "hello" && ctl.Version === "1.0-1",
      `Package=${ctl.Package} Version=${ctl.Version}`);
  add("and a MULTI-LINE description survives as more than its first line",
      ctl.Description === CONTROL.Description,
      `${JSON.stringify(String(ctl.Description).slice(0, 40))}...`);
  add("a line that is not Key: value is refused",
      refusal(() => parseControl("not a field\n")) === "EBADCTRL",
      refusal(() => parseControl("not a field\n")));
  add("a continuation with no field above it is refused",
      refusal(() => parseControl("  orphan\n")) === "EBADCTRL",
      refusal(() => parseControl("  orphan\n")));
  add("a status file splits into stanzas on a blank line",
      parseStanzas("Package: a\nVersion: 1\n\nPackage: b\nVersion: 2\n").length === 2,
      "two stanzas");

  /* ---- the whole package ------------------------------------------------------------------- */
  const files = control
    ? FILES.map((f) => ({ ...f, mode: 0o644 }))   // the control strips the execute bit
    : FILES;
  const deb = writeDeb({ control: CONTROL, files });
  const read = readDeb(deb);
  add("a .deb round-trips its control", read.control.Package === "hello",
      `Package=${read.control.Package}`);
  add("and its payload", read.files.length === 2, `${read.files.length} file(s)`);
  add("and THE EXECUTE BIT, which is what the installer acts on",
      control ? read.files[0].mode === 0o644 : read.files[0].mode === 0o755,
      `usr/bin/hello is 0o${read.files[0] ? read.files[0].mode.toString(8) : "?"}`);
  add("and it ships a .desktop entry, which is how it reaches a menu",
      read.files.some((f) => f.name.endsWith(".desktop")),
      read.files.map((f) => f.name).join(", "));
  // A DESKTOP ENTRY IS A DIFFERENT FORMAT FROM A CONTROL FILE, AND THIS CLAUSE IS WHY THAT IS NOW
  // WRITTEN DOWN. It first asserted `parseControl` could read one, and `parseControl` refused
  // `Type=Application` as "not a Key: value line" — correctly. Desktop entries are `Key=Value`
  // under `[Group]` headers (XDG Desktop Entry Spec); control files are RFC822 `Key: value`. The
  // package SHIPS the entry; reading it belongs to a reader of its own.
  add("the .desktop entry it ships is INI-shaped, NOT a control stanza", (() => {
    const d = read.files.find((f) => f.name.endsWith(".desktop"));
    const text = DEC.decode(d.bytes);
    const grouped = text.startsWith("[Desktop Entry]");
    const said = refusal(() => parseControl(text.replace(/^\[Desktop Entry\]\n/, "")));
    return grouped && said === "EBADCTRL";
  })(), "it carries a [Desktop Entry] group header, and parseControl rightly refuses its body");

  add("a package with no Package field is refused",
      refusal(() => writeDeb({ control: { Version: "1" }, files: [] })) === "EMISSINGFIELD",
      refusal(() => writeDeb({ control: { Version: "1" }, files: [] })));
  add("an archive whose first member is not debian-binary is refused",
      refusal(() => readDeb(writeAr([{ name: "control.tar", bytes: new Uint8Array(0) }])))
        === "ENOTDEB",
      refusal(() => readDeb(writeAr([{ name: "control.tar", bytes: new Uint8Array(0) }]))));
  add("a format version that is not 2.x is refused", (() => {
    const bad = writeAr([
      { name: "debian-binary", bytes: ENC.encode("3.0\n") },
      { name: "control.tar", bytes: writeTar([{ name: "control", bytes: ENC.encode("Package: a\nVersion: 1\nArchitecture: all\n") }]) },
      { name: "data.tar", bytes: writeTar([]) },
    ]);
    return refusal(() => readDeb(bad)) === "EBADVER";
  })(), "debian-binary saying 3.0");
  add("a package missing data.tar is refused", (() => {
    const bad = writeAr([
      { name: "debian-binary", bytes: ENC.encode("2.0\n") },
      { name: "control.tar", bytes: writeTar([{ name: "control", bytes: ENC.encode("Package: a\nVersion: 1\nArchitecture: all\n") }]) },
    ]);
    return refusal(() => readDeb(bad)) === "ENODATA";
  })(), "no data.tar member");
  add("a control with no Architecture is refused when READ, not only when written", (() => {
    const bad = writeAr([
      { name: "debian-binary", bytes: ENC.encode("2.0\n") },
      { name: "control.tar", bytes: writeTar([{ name: "control", bytes: ENC.encode("Package: a\nVersion: 1\n") }]) },
      { name: "data.tar", bytes: writeTar([]) },
    ]);
    return refusal(() => readDeb(bad)) === "EMISSINGFIELD";
  })(), "a stanza with two of the three required fields");

  return clauses;
}

const control = process.argv.includes("--control");
main(control);

for (const c of clauses) {
  console.log(`  ${c.ok ? "ok  " : "RED "} ${c.tag.padEnd(68)} ${c.why}`);
}
const ok = clauses.filter((c) => c.ok).length;
console.log(`\n  ${ok} of ${clauses.length} clauses`);

if (control) {
  /* THE CONTROL STRIPS THE EXECUTE BIT FROM THE PAYLOAD. The mode clause MUST follow it and every
   * other clause MUST hold — which is what shows that clause reads the package and is not an
   * assertion over a constant. */
  const modeClause = clauses.find((c) => c.tag.startsWith("and THE EXECUTE BIT"));
  const others = clauses.filter((c) => c !== modeClause);
  if (!modeClause.ok) {
    console.error("CONTROL FAILED: the mode clause did not follow the package's own mode");
    process.exit(4);
  }
  if (others.some((c) => !c.ok)) {
    console.error("CONTROL FAILED: it moved more than the mode: "
      + others.filter((c) => !c.ok).map((c) => c.tag).join("; "));
    process.exit(4);
  }
  console.log("\nCONTROL SUCCEEDED: a 0o644 payload reads back 0o644 and nothing else moved, so "
    + "the mode clause is coupled to the package.");
  process.exit(0);
}

if (ok !== clauses.length) {
  console.error(`FAILED: ${clauses.length - ok} clause(s) red`);
  process.exit(1);
}
console.log("\nALL GREEN. Now run bench/m24-pkg/crosscheck.sh: a real ar and tar are the test of "
  + "whether this is a .deb or a lookalike.");
