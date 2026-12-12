#!/usr/bin/env python3
"""Assert every repo-relative path referenced in an authored doc actually exists.

Only the authored docs are checked. `docs/designs/` and `docs/research/` are verbatim artifacts
kept as evidence, and a bare path in them often means a webxp file or a file a candidate design
proposed and which was never built — see CLAUDE.md, Path conventions.
"""
import os
import re
import sys

AUTHORED = [
    'CLAUDE.md', 'README.md', 'CONTEXT.md', 'PLAN.md', 'MILESTONES.md',
    'docs/CONSTRAINTS.md', 'docs/PRACTICES.md', 'docs/PROCEDURES.md', 'docs/ABI.md',
    'docs/DECISIONS.md', 'docs/GLOSSARY.md', 'docs/LEARNING-MODE.md',
    'bench/coep-tiles/README.md', 'bench/m2-attack/README.md',
    'bench/syscall-contention/README.md', 'src/README.md',
    'docs/handoff/CONTINUE-HERE.md',
]

#: Directories whose markdown is a verbatim artifact kept as evidence, never authored prose.
VERBATIM = ('docs/designs', 'docs/research', 'src/doc')

#: A markdown file that is NOT authored prose: a point-in-time artifact superseded by the thing
#: that got built, the class CLAUDE.md's "Path conventions in the docs" tells a reader not to go
#: looking in. Same treatment as docs/designs/ and docs/research/.
#:
#: Each row carries a GUARD, not only a reason. The premise of every exclusion here is that
#: CLAUDE.md routes no reader to the file — it is in neither the onboarding table nor the map —
#: and `guard_exclusions` asserts exactly that, so adding one of these to the onboarding table
#: turns the exclusion RED and demands reclassification. The model is `UNFETCHED` in
#: `scripts/publish.py`, where an allowance refuses the assembly once its capability returns.
#: Without the guard this dict is a KNOWN_RED with better manners: an entry that goes on printing
#: a reason after the reason stops being true, which is P16 one level up.
NOT_AUTHORED = {
    'docs/PLAN-SHELL.md': 'a superseded plan. It describes a pre-D43 tree — its '
                          '`src/wm/desktop.mjs` was deleted by 860e26c, which merged the desktop '
                          'onto the file manager grid (320)',
    'docs/PRD-SHELL.md': 'a product requirements doc. Its `www/m7-m10.html` is page-RANGE '
                         'shorthand for four files and was never a filename, so the path regex '
                         'is reading prose rather than finding a defect',
}

#: Where CLAUDE.md routes a reader. An excluded doc named here has stopped being an artifact.
ROUTER = 'CLAUDE.md'

#: Referenced on purpose, not built yet. MILESTONES.md says which milestone owes each.
OWED = set()

#: Only paths inside backticks or parentheses. A bare path in prose is a known blind spot:
#: widening this matches prose like "the src directory". Backtick the path in the doc instead.
PATH_RE = re.compile(
    r'[`(]((?:docs/|src/|bench/|scripts/|www/|mockups/|\.\./)[A-Za-z0-9_./\-]+'
    r'\.(?:md|py|mjs|html|json|txt))[`)]'
)


def discover(root):
    """Every markdown file that is authored prose, found rather than listed.

    The list above is what gets CHECKED; this is what EXISTS. A doc that is neither listed nor
    excused is the defect this function is for: five docs — `docs/PRACTICES.md` among them —
    were outside the gate for as long as they existed, and nothing said so, because membership
    was a hand-maintained list and a new file joins it only if someone remembers.
    """
    found = []
    for dirpath, dirnames, filenames in os.walk(root):
        rel = os.path.relpath(dirpath, root)
        rel = '' if rel == '.' else rel
        dirnames[:] = [d for d in dirnames
                       if not d.startswith('.') and d not in ('build', 'node_modules')
                       and os.path.join(rel, d).replace(os.sep, '/') not in VERBATIM]
        for name in filenames:
            if name.endswith('.md'):
                found.append(os.path.join(rel, name).replace(os.sep, '/').lstrip('./'))
    return sorted(found)


def guard_exclusions(router_text, excluded):
    """Refuse an exclusion whose premise has stopped holding.

    An excluded doc is excused because CLAUDE.md routes nobody to it. The moment CLAUDE.md names
    it, that is false, and the exclusion must go red rather than keep printing a reason that has
    become untrue. Returns the rows whose guard has failed.
    """
    return sorted(d for d in excluded if d in router_text)


def scan(authored, mutate=None):
    broken, checked, missing_docs = [], 0, []

    sibling = set()
    for doc in authored:
        if not os.path.exists(doc):
            missing_docs.append(doc)
            continue
        text = open(doc).read()
        if mutate is not None:
            text = mutate(doc, text)
        for m in PATH_RE.finditer(text):
            target = m.group(1)
            if target in OWED:
                continue
            # After the skips, so the reported count is references actually checked.
            checked += 1
            # References into the predecessor are to a SIBLING repository, not to this one.
            # They do not resolve from a fresh clone, or from inside a git worktree, and that
            # is not an error — CLAUDE.md tells the reader to clone it alongside. Report, never
            # fail, or the checker breaks every time it runs somewhere reasonable.
            if 'webxp/' in target:
                sibling.add(target)
                continue
            # Authored prose writes paths from the repo root; allow doc-relative too.
            candidates = [os.path.normpath(target),
                          os.path.normpath(os.path.join(os.path.dirname(doc), target))]
            if not any(os.path.exists(c) for c in candidates):
                broken.append((doc, target))

    return broken, checked, missing_docs, sibling


def main() -> int:
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    os.chdir(root)
    prove = '--prove-failure' in sys.argv

    if prove:
        return prove_failure(root)

    broken, checked, missing_docs, sibling = scan(AUTHORED)
    unguarded = [d for d in discover(root)
                 if d not in AUTHORED and d not in NOT_AUTHORED]
    stale = guard_exclusions(open(ROUTER).read(), NOT_AUTHORED)

    for doc in missing_docs:
        print(f"  MISSING DOC  {doc}")
    for doc, target in sorted(set(broken)):
        print(f"  BROKEN       {doc} -> {target}")
    for doc in unguarded:
        print(f"  UNGUARDED    {doc} is authored prose and no gate reads it")
    for doc in stale:
        print(f"  STALE EXCUSE {doc} is excluded for not being in {ROUTER}, which now names it")

    print(f"checked {checked} path references across {len(AUTHORED)} authored docs")
    if OWED:
        print("owed (referenced on purpose, not built yet): " + ", ".join(sorted(OWED)))
    for doc, why in sorted(NOT_AUTHORED.items()):
        print(f"not checked: {doc} — {why}")
    if sibling:
        parent = os.path.dirname(root)
        here = os.path.isdir(os.path.join(parent, 'webxp'))
        state = 'present' if here else 'NOT CLONED — see CLAUDE.md, Path conventions'
        print(f"sibling repo refs: {len(sibling)} into ../webxp ({state})")
    if broken or missing_docs or unguarded or stale:
        print(f"FAIL: {len(broken)} broken, {len(missing_docs)} missing, "
              f"{len(unguarded)} unguarded, {len(stale)} stale excuse(s)")
        return 1
    print("ok")
    return 0


#: Each mutant names the ONE problem it must provoke. A mutant scored on "did the gate complain"
#: passes while complaining about something else entirely: measured in `scripts/check_practices.py`
#: on 2026-12-12, where four of five mutants were scored against a numbering clause none of them
#: was about, so reverting the fix under test still reported every control caught.
MUTANTS = [
    ('a reference to a file that does not exist', 'BROKEN',
     lambda doc, text: text + '\n\nSee `docs/THIS-FILE-DOES-NOT-EXIST.md` for more.\n'),
    ('a doc listed in AUTHORED that is not on disk', 'MISSING DOC', None),
    ('an authored doc that no gate reads', 'UNGUARDED', None),
    ('an exclusion whose premise has stopped holding', 'STALE EXCUSE', None),
]


def prove_failure(root):
    """Show this gate capable of failing, one named problem per mutant.

    Without this the checker had never been observed to fail. A gate nobody has seen fail is a
    gate nobody has checked, and this one guards every path reference in the normative docs.
    """
    missed = []

    broken, _, _, _ = scan(AUTHORED, mutate=MUTANTS[0][2])
    ok = any(t.endswith('THIS-FILE-DOES-NOT-EXIST.md') for _, t in broken)
    print(f"  {'ok  ' if ok else 'MISS'}  {MUTANTS[0][0]} -> {MUTANTS[0][1]}")
    if not ok:
        missed.append(MUTANTS[0][0])

    _, _, missing_docs, _ = scan(AUTHORED + ['docs/NO-SUCH-DOC.md'])
    ok = 'docs/NO-SUCH-DOC.md' in missing_docs
    print(f"  {'ok  ' if ok else 'MISS'}  {MUTANTS[1][0]} -> {MUTANTS[1][1]}")
    if not ok:
        missed.append(MUTANTS[1][0])

    # Drop a real doc from the list and assert discovery names THAT doc, not merely some doc.
    dropped = 'docs/PRACTICES.md'
    shorter = [d for d in AUTHORED if d != dropped]
    unguarded = [d for d in discover(root) if d not in shorter and d not in NOT_AUTHORED]
    ok = unguarded == [dropped]
    print(f"  {'ok  ' if ok else 'MISS'}  {MUTANTS[2][0]} -> {MUTANTS[2][1]} ({unguarded})")
    if not ok:
        missed.append(MUTANTS[2][0])

    # The router is asked for ONE excluded doc, so the mutant proves the guard reads the premise
    # rather than merely finding some string. A guard with no mutant is this file's own P16.
    watched = sorted(NOT_AUTHORED)[0]
    stale = guard_exclusions(f"| 9 | `{watched}` | a row that now routes a reader |", NOT_AUTHORED)
    ok = stale == [watched]
    print(f"  {'ok  ' if ok else 'MISS'}  {MUTANTS[3][0]} -> {MUTANTS[3][1]} ({stale})")
    if not ok:
        missed.append(MUTANTS[3][0])

    if missed:
        print(f"PROOF FAILED: {len(missed)} of {len(MUTANTS)} mutants went undetected")
        for m in missed:
            print(f"  MISSED  {m}")
        return 1
    print(f"proof succeeded: {len(MUTANTS)} of {len(MUTANTS)} mutants caught, "
          "each on its own declared problem")
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
