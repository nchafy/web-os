#!/usr/bin/env python3
"""Round 9 F1, the browser-side BEFORE: put the pre-fix slot reader back and boot the real page.
Usage: f9unfix_slot.py <destination-tree>
"""
import pathlib
import sys

ANCHOR = """  async readWhole(name) {
    const r = await this.io.request(IO_READ_ALL, { dir: "", name });
    if (typeof r === "number") return { errno: -r };
    if (r.absent || !r.bytes) return null;
    return new Uint8Array(r.bytes);
  }"""

PATCHED = """  async readWhole(name) {
    const r = await this.io.request(IO_READ_ALL, { dir: "", name });
    return typeof r === "number" || !r.bytes ? null : new Uint8Array(r.bytes);
  }"""


def main() -> int:
    if len(sys.argv) != 2:
        print("usage: f9unfix_slot.py <destination-tree>", file=sys.stderr)
        return 2
    root = pathlib.Path(sys.argv[1])
    path = root / "src" / "kernel" / "store.mjs"
    if not path.exists():
        print(f"{path} is not there, so nothing was patched", file=sys.stderr)
        return 3
    text = path.read_text(encoding="utf-8")
    n = text.count(ANCHOR)
    if n != 1:
        print(f"anchor in src/kernel/store.mjs matched {n} time(s); nothing was patched",
              file=sys.stderr)
        return 1
    path.write_text(text.replace(ANCHOR, PATCHED), encoding="utf-8")
    print("put the pre-fix slot reader back in src/kernel/store.mjs readWhole")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
