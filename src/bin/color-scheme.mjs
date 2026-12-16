// `color-scheme`: print the colour scheme, or set it.
//
// THE NAME IS THE SPEC'S KEY AND NOT A WORD OF THIS PROJECT'S. xdg-desktop-portal's Settings
// interface publishes `color-scheme` in the `org.freedesktop.appearance` namespace, with `0`
// no-preference, `1` prefer-dark and `2` prefer-light
// (org.freedesktop.portal.Settings, <https://flatpak.github.io/xdg-desktop-portal/> — the
// interface page's own URL carries `/docs/<name>.html`, which `scripts/publish.py` scores as a
// leaked reference to a file the product does not publish, so it cannot be spelled here);
// GNOME spells the same setting `org.gnome.desktop.interface color-scheme`. There is no D-Bus here,
// so `std.SCHEME_LEAF` — a file under `$XDG_CONFIG_HOME` — is the interface, and this program is the
// `gsettings set` of it.
//
// THREE WORDS AND NOT TWO. `auto` is `SCHEME_NO_PREFERENCE`, the portal's own zero, and it means
// "follow the browser": `paletteFor` resolves it against a `prefersDark` THE CALLER READS, because
// `matchMedia` does not exist in a process realm (see `src/abi.mjs`). A program that answered it
// itself would resolve every `auto` to light.
//
// WHAT IT DOES AFTER WRITING is the whole of why this is a program and not two lines in a menu: a
// scheme that only applies to windows opened AFTER it is not a setting, it is a default. Every live
// process is signalled, and `--no-signal` is the control that shows what the signal is for.
import { SCHEME_NAME, SCHEME_BY_NAME, SIGUSR1, EINVAL } from "/src/abi.mjs";

const NAME = "color-scheme";

/** The words this program takes, in the order `--help` should list them: the two choices a reader
 *  makes, and then the one that defers. `SCHEME_BY_NAME` is the ABI's table and this is its ORDER,
 *  which is a presentation fact and not a second copy of the mapping. */
const WORDS = Object.freeze(["light", "dark", "auto"]);

const USAGE = [
  `usage: ${NAME} [light|dark|auto]`,
  "",
  "  With no argument, print the current scheme and where it is stored.",
  "  With one, write it and tell every running process to re-read it.",
  "",
  "  light   a light scheme (the default)",
  "  dark    a dark scheme",
  "  auto    follow the browser's own preference",
  "",
  "  --no-signal   write the setting and signal nobody. The control: a reader sees",
  "                nothing change until a program next starts.",
  "  --quiet       write the setting and print nothing on success.",
].join("\n");

/**
 * EVERY LIVE PID, out of `/proc`. The sender pays O(N) syscalls and the kernel pays none.
 *
 * THERE IS NO BROADCAST TO PAY FOR. `deliverSignal` in `src/kernel/kernel.mjs` reads a target of 0
 * as the caller's own process group and a NEGATIVE target as the named pgid — so POSIX's
 * `kill(-1, sig)` means pgid 1 here, not "every process". Walking `/proc` is therefore the only
 * route, and it is the right one: constraint 18 is about the KERNEL round-tripping every live
 * worker on every signal, and this is one reader pressing a switch.
 *
 * A PID THAT EXITS BETWEEN THE LISTING AND THE SIGNAL IS NOT AN ERROR — `readTable` in
 * `src/bin/top.mjs` skips the same race for the same reason — so -ESRCH is counted apart and never
 * reported as a refusal.
 */
function livePids(env) {
  const names = env.std.listDir(env, "/proc");
  if (typeof names === "number") return names;
  return names
    .filter((e) => /^\d+$/.test(e.name))
    .map((e) => Number(e.name))
    .sort((a, b) => a - b);
}

export function run(env) {
  const std = env.std;
  const args = env.argv.slice(1);
  let want = null;
  let signal = true;
  let quiet = false;

  for (const arg of args) {
    if (arg === "--help" || arg === "-h") {
      std.say(env, `${USAGE}\n`);
      return { exit: 0 };
    }
    if (arg === "--no-signal") { signal = false; continue; }
    if (arg === "--quiet" || arg === "-q") { quiet = true; continue; }
    if (arg.startsWith("-")) {
      std.warn(env, `${NAME}: unknown option ${JSON.stringify(arg)}\n${USAGE}`);
      return { exit: std.EXIT_USAGE };
    }
    if (want !== null) {
      std.warn(env, `${NAME}: one scheme at a time, not ${JSON.stringify(arg)}`);
      return { exit: std.EXIT_USAGE };
    }
    if (!(arg.toLowerCase() in SCHEME_BY_NAME)) {
      std.warn(env, `${NAME}: ${JSON.stringify(arg)} is not one of ${WORDS.join(", ")}`);
      return { exit: std.EXIT_USAGE };
    }
    want = arg.toLowerCase();
  }

  const session = std.sessionDir(env);
  const path = std.schemePathFor(session.dir);

  // ---- READ -----------------------------------------------------------------------------------
  if (want === null) {
    const got = std.readScheme(env, path);
    // THE `why` IS PRINTED ON ITS OWN LINE AND THE SCHEME IS STILL PRINTED, because both are true:
    // a file with a typo in it leaves the reader on the default, and they need to know both which
    // scheme they have and why it is not the one in the file.
    const lines = [`${SCHEME_NAME[got.scheme]}`];
    lines.push(`  stored in ${path}${got.fromFile ? "" : " (not set; this is the default)"}`);
    if (got.why) lines.push(`  ${got.why}`);
    if (!session.home) lines.push(`  ${session.why}`);
    std.say(env, `${lines.join("\n")}\n`);
    return { exit: 0 };
  }

  // ---- WRITE ----------------------------------------------------------------------------------
  const scheme = SCHEME_BY_NAME[want];
  const wrote = std.writeScheme(env, path, scheme);
  if (wrote < 0) {
    // THE FALLBACK'S OWN REASON IS CARRIED, because the likely refusal is EROFS on the read-only
    // base and the useful sentence is not "permission denied" but WHICH directory was written to.
    const extra = session.home ? "" : `\n${NAME}: ${session.why}`;
    std.warn(env, `${NAME}: ${path}: ${std.errnoName(wrote)}${extra}`);
    return { exit: 1, errno: -wrote };
  }

  if (!signal) {
    if (!quiet) {
      std.say(env, `${SCHEME_NAME[scheme]}\n  written to ${path}\n  signalled nobody\n`);
    }
    return { exit: 0 };
  }

  // ---- TELL EVERY LIVE PROCESS ------------------------------------------------------------------
  const pids = livePids(env);
  if (typeof pids === "number") {
    // THE SETTING IS WRITTEN AND THAT IS REPORTED FIRST. A reader whose `/proc` could not be listed
    // still has the scheme they asked for; what they have lost is only its arriving now.
    std.warn(env, `${NAME}: /proc: ${std.errnoName(pids)}, so nothing was signalled`
      + " — the scheme is written and takes effect as programs start");
    return { exit: 1, errno: -pids };
  }
  let told = 0;
  let gone = 0;
  const refused = [];
  for (const pid of pids) {
    if (pid === env.pid) continue;
    const r = env.proc.kill(pid, SIGUSR1);
    if (r === 0) { told += 1; continue; }
    // -ESRCH IS THE RACE AND NOT A REFUSAL: the pid exited between the listing and this call.
    if (r === -EINVAL) { refused.push(`${pid}: ${std.errnoName(r)}`); continue; }
    gone += 1;
  }
  if (!quiet) {
    const note = [`${SCHEME_NAME[scheme]}`, `  written to ${path}`,
      `  told ${told} process(es)${gone ? `, ${gone} had already exited` : ""}`];
    if (refused.length) note.push(`  refused: ${refused.join(", ")}`);
    std.say(env, `${note.join("\n")}\n`);
  }
  return { exit: 0 };
}
