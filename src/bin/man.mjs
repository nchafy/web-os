// `man`: show a program's manual page.
//
// The contract this program is written against is in src/bin/true.mjs.
//
// One page per invocation, which is the whole reason this program exists. `cat /usr/doc/<name>.txt`
// played man's role by default rather than by design, and `scripts/check.py` read every installed
// page into one terminal to assert them — so every page shared `src/wm/terminal.mjs`'s 400-line
// scrollback and a new page cost the others their rows. A reader who asks for one page is shown
// one page, and the budget is per page.
//
// There are no sections. This filesystem has one flat `/usr/doc`, not `man1/` through `man8/`, so
// `man 2 open` has no meaning here and no section argument is parsed.

import { O_RDONLY } from "/src/abi.mjs";

const NAME = "man";

/** The gloss column a title line uses, from `docs/STYLE.md` S7. */
const TITLE_SEP = " -- ";

/**
 * Every page installed under `DOC_DIR`, as bare program names, sorted.
 *
 * A name is derived by stripping `DOC_EXT`, so the set is whatever the provider mounted rather
 * than a list this program keeps. A page with no manifest row in `src/kernel/providerfs.mjs` is
 * not installed and is correctly absent here.
 */
function pagesIn(env) {
  const std = env.std;
  const rows = std.listDir(env, std.DOC_DIR);
  if (typeof rows === "number") return rows;
  return rows
    .map((e) => e.name)
    .filter((name) => name !== "." && name !== ".." && name.endsWith(std.DOC_EXT))
    .map((name) => name.slice(0, -std.DOC_EXT.length))
    .sort();
}

/** `name`'s page text, or a negative errno. */
function pageText(env, name) {
  return env.std.readFileText(env, env.std.docPathFor(name));
}

/**
 * The one-line description a page carries on line 1, as `name -- description.`
 *
 * Returns the whole first line when the separator is absent, because a page that stops using the
 * shape is still worth listing under `-k`. The separator is not asserted here; S7 and
 * `scripts/check.py` are where the shape is enforced.
 */
function titleOf(text) {
  const first = (text.split("\n", 1)[0] || "").trim();
  const at = first.indexOf(TITLE_SEP);
  return at < 0 ? first : first.slice(at + TITLE_SEP.length).trim();
}

/**
 * `-k`: the pages whose name or description matches ANY of `keywords`, case-insensitively.
 *
 * Several keywords are a union and never one joined needle. `apropos xclip sort` answers the xclip
 * hits and the sort hits; joining them searches for the literal "xclip sort", which is installed
 * nowhere, so a reader who types two words is told "nothing appropriate" about two pages that are
 * both mounted and each findable alone. The defect hid behind a plausible pass: `man -k file
 * manager` printed `files` anyway, because "file manager" happens to be a substring of that one
 * description, so a clause written with that example is green over the bug.
 *
 * Matching is substring and not regex, which is what a real apropos does here despite man-db
 * documenting `-r` as its default: measured on the host, `apropos '^wc$'` answers nothing
 * appropriate.
 *
 * A PAGE THAT CANNOT BE READ IS STILL LISTED, by its name, with the errno where its description
 * would be. Skipping it would make an installed page invisible to the one command that searches
 * for pages — so a reader looking for `xclip` would be told "nothing appropriate" about a page that
 * is mounted and right there, which is the swallowed failure docs/STYLE.md S5 is about. The NAME
 * comes from the listing and needs no read, so it is still matched against every keyword; the
 * description cannot be. Testing it against only the first would make an unreadable page invisible
 * to a multi-word search while a readable one is not.
 */
function apropos(env, keywords) {
  const std = env.std;
  const names = pagesIn(env);
  if (typeof names === "number") {
    return std.complain(env, NAME, std.DOC_DIR, std.errnoName(names));
  }
  const needles = keywords.map((k) => k.toLowerCase());
  const hits = (haystack) => {
    const low = haystack.toLowerCase();
    return needles.some((n) => low.includes(n));
  };
  let found = 0;
  for (const name of names) {
    const text = pageText(env, name);
    if (typeof text !== "string") {
      if (!hits(name)) continue;
      std.say(env, `${name}${TITLE_SEP}unreadable (${std.errnoName(text)})\n`);
      found += 1;
      continue;
    }
    const title = titleOf(text);
    if (!hits(name) && !hits(title)) continue;
    std.say(env, `${name}${TITLE_SEP}${title}\n`);
    found += 1;
  }
  if (found === 0) {
    const tried = keywords.map((k) => JSON.stringify(k)).join(", ");
    std.warn(env, `${NAME}: nothing appropriate for ${tried}\n`);
    return 1;
  }
  return 0;
}

export function run(env) {
  const std = env.std;
  const parsed = std.getopt((env.argv || []).slice(1), "kw");
  if (parsed.bad) {
    std.warn(env, `${NAME}: ${parsed.why} ${JSON.stringify(parsed.bad)}\n`);
    std.warn(env, `usage: ${NAME} [-k] [-w] NAME...\n`);
    return { exit: std.EXIT_USAGE };
  }
  const { flags, operands } = parsed;

  if (operands.length === 0) {
    // `man` alone is a question, not an error about syntax, which is what Linux's man says too.
    std.warn(env, `What manual page do you want?\nFor example, try ${NAME} ${NAME}.\n`);
    return { exit: 1 };
  }

  if (flags.k) return { exit: apropos(env, operands) };

  let status = 0;
  for (const name of operands) {
    if (name.includes("/")) {
      // A page is named by program, never by path: `man /usr/doc/ls.txt` would make this program a
      // second way to read an arbitrary file, and `cat` is already that.
      status = std.complain(env, NAME, name, "a page is named by program, not by path");
      continue;
    }
    if (flags.w) {
      // `-w` answers where the page is without reading it, so it must still refuse a name that
      // has none. A path printed for an absent page is a path that answers ENOENT.
      const probe = env.fs.open(std.docPathFor(name), O_RDONLY);
      if (probe < 0) {
        status = std.complain(env, NAME, name, "no manual entry");
        continue;
      }
      env.fs.close(probe);
      std.say(env, `${std.docPathFor(name)}\n`);
      continue;
    }
    const text = pageText(env, name);
    if (typeof text === "number") {
      // The errno is named rather than swallowed, per docs/STYLE.md S5: a reader who sees EACCES
      // knows something different from one who sees ENOENT.
      status = std.complain(env, NAME, name, `no manual entry (${std.errnoName(text)})`);
      continue;
    }
    std.say(env, text.endsWith("\n") ? text : `${text}\n`);
  }
  return { exit: status };
}
