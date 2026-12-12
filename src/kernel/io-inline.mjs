// M0b's negative control: the storage edge, hosted on the dispatch thread.

import { makeIoCore } from "./iocore.mjs";

/**
 * @param {() => FileSystemDirectoryHandle|null} rootOf  the kernel's OPFS root.
 * @param {(why: string) => void} note  how a failure nobody is awaiting reaches the page.
 */
export function makeInlineIo(rootOf, note) {
  const core = makeIoCore({ note: note || (() => {}) });
  return {
    inline: true,
    boot() {},
    start() { return core.start(rootOf()); },
    register(pid, sab) { core.register(pid, sab); },
    unregister(pid) { core.unregister(pid); },
    outstanding() { return 0; },
    request(t, m) { return core.request(t, m); },
  };
}
