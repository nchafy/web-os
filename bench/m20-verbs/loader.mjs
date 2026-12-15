// A resolve hook that makes `/src/abi.mjs` mean this repository's `src/abi.mjs`.
//
// WHY IT EXISTS. A program in `src/bin/` is served to a browser and imports `/src/abi.mjs` — a
// ROOT-RELATIVE URL, which is the only spelling that works for a module the kernel loads as a blob
// (`src/kernel/kernel.mjs`). Node resolves that against the filesystem root, so `probe.mjs` cannot
// import a program at all without this. The alternative was a probe that rewrote the import and
// then tested its own rewritten copy, which is the stale-copy dishonesty `CLAUDE.md` names: this
// imports the file that ships.
//
// IT REWRITES NOTHING BUT A SERVER-ABSOLUTE PATH. A specifier that matches no prefix in `ROOTED`
// is handed straight to the next resolver, so a typo in a program's import surfaces as a
// resolution failure rather than silently finding something nearby.
//
// `/www/` IS THE SECOND PREFIX AND IT IS NOT A WIDENING. `www/shell.mjs` imports
// `/www/pagekernel.mjs` by the same root-relative spelling a program uses for the ABI, so without
// it `scripts/check_modules.py` could not evaluate the page's own modules at all -- and a gate that
// cannot reach its subject must fail rather than skip it. The two prefixes together are exactly
// "a server-absolute path means this repository", which is what this hook has always been.
import { pathToFileURL } from "node:url";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
/** The repository root: `bench/m20-verbs/` is two levels down. Resolved from this file's own path
 *  rather than from the caller's cwd, which is `scripts/serve.py`'s rule for the same reason. */
const ROOT = join(HERE, "..", "..");

/** The server-absolute prefixes this repository serves modules under. Not `/` itself: a bare
 *  absolute path that is not one of these is a real filesystem path and must stay one. */
const ROOTED = ["/src/", "/www/"];

export function resolve(specifier, context, next) {
  if (ROOTED.some((p) => specifier.startsWith(p))) {
    return { url: pathToFileURL(join(ROOT, specifier)).href, shortCircuit: true };
  }
  return next(specifier, context);
}
