#!/usr/bin/env python3
"""Assert every repo-relative path referenced in an authored doc actually exists.

Only the authored docs are checked. `docs/designs/` and `docs/research/` are verbatim artifacts
kept as evidence, and a bare path in them often means a webxp file or a file a candidate design
proposed and which was never built — see CLAUDE.md, Path conventions.
"""
import os
import re
import subprocess
import sys

AUTHORED = [
    'CLAUDE.md', 'README.md', 'CONTEXT.md', 'PLAN.md', 'MILESTONES.md',
    'docs/CONSTRAINTS.md', 'docs/PRACTICES.md', 'docs/PROCEDURES.md', 'docs/ABI.md',
    'docs/DECISIONS.md', 'docs/GLOSSARY.md', 'docs/LEARNING-MODE.md', 'docs/STYLE.md',
    'docs/PROGRAMS.md',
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


#: A `path:NNN` citation, and the identifiers the same SENTENCE attributes to it. Resolving the
#: path and stopping is what let two addresses in `docs/PRACTICES.md` P9 — the rule whose subject
#: is verifying a brief against the code — drift by 13,500 and 1,460 lines unnoticed.
ANCHOR = re.compile(r'`((?:docs|scripts|src|bench|www|mockups)/[A-Za-z0-9_./-]+'
                    r'\.(?:md|py|mjs|html|json|txt)):(\d+)(?:-\d+)?`')
NAMED = re.compile(r'`(--?[a-z][a-z0-9-]{1,30}|[A-Za-z_][A-Za-z0-9_]{2,40})`')

#: How far a cited line may sit from the identifier it names. Generous on purpose: an edit above a
#: function moves its address without making the citation wrong, and the defect this catches is a
#: citation off by thousands of lines, not by twenty.
ANCHOR_SLACK = 40

#: An identifier, not an English word. `files`, `detail`, `home` and `under` appear in backticks as
#: prose and match everywhere in a 20,000-line file, so they make the test fire at random. A name
#: earns a vote only if it is shaped like code: an underscore, or an inner capital.
CODE_SHAPED = re.compile(r"^--|_|[a-z][A-Z]")


def check_anchors(authored, override=None):
    """Assert a `path:NNN` citation lands near the identifier its own sentence names.

    The window is searched for the identifier's REAL lines rather than scanned for any mention of
    it, so the test is "is the thing I named here" and not "is the thing I named nearby". An
    identifier absent from the target entirely is skipped: the sentence is talking about something
    else, and guessing would make this a prose linter.
    """
    bad, judged, skipped = [], 0, 0
    for doc in authored:
        if not os.path.exists(doc):
            continue
        text = (override or {}).get(doc) or open(doc).read()
        for m in ANCHOR.finditer(text):
            target, cited = m.group(1), int(m.group(2))
            if not os.path.exists(target) or 'webxp/' in target:
                continue
            # The SAME SENTENCE only. A wider window reads a neighbour's identifiers and reports
            # the citation for a claim it was never making — measured, 14 of 23 anchors flagged
            # with a 300-character window, most of them the window's fault.
            lo = max(text.rfind('.', 0, m.start()), text.rfind('\n\n', 0, m.start()))
            hi = text.find('.', m.end())
            names = set(NAMED.findall(text[lo + 1:hi if hi > 0 else len(text)]))
            lines = open(target, errors='replace').read().splitlines()
            # A sentence may name several identifiers and cite ONE line. The citation is right if
            # ANY of them is there, so a miss is only a miss when every candidate is far away.
            # Failing on the first absent name reported 5 anchors, 4 of them correct citations
            # whose sentence happened to mention a second symbol from elsewhere in the file.
            candidates = [n for n in sorted(names) if CODE_SHAPED.search(n)]
            found = {}
            for name in candidates:
                at = [i + 1 for i, line in enumerate(lines) if name in line]
                if at:
                    found[name] = at
            if not found:
                # NOT CHECKED, and the count is reported rather than folded into the pass. An
                # anchor whose sentence names no code-shaped identifier gives this test nothing
                # to look up, and calling that "verified" is the overclaim P16 is about.
                skipped += 1
                continue
            judged += 1
            if not any(abs(n - cited) <= ANCHOR_SLACK
                       for at in found.values() for n in at):
                name, at = min(found.items(),
                               key=lambda kv: min(abs(n - cited) for n in kv[1]))
                bad.append((doc, f"{target}:{cited}", name,
                            min(at, key=lambda n: abs(n - cited))))
    return bad, judged, skipped


#: A citation whose target line has been rewritten since the sentence was written, recorded with
#: the address it should name. Each row is GUARDED the same way `NOT_AUTHORED` is: if it stops
#: being suspect the entry refuses itself, so a fixed anchor cannot keep a stale excuse.
#: Anchors whose cited line is newer than the sentence citing it AND which are right anyway, each
#: with the reason. A row here is an expiry: `fixed_excuses` reports one that has stopped being
#: suspect, so an excuse cannot outlive its cause.
# P18's own evidence list QUOTES stale citations found in other documents as examples of the defect
# it is about, so a line it names is deliberately the wrong one and this arm reads a quotation
# rather than a claim. `docs/PRACTICES.md:476` was excused on exactly that ground while
# `src/kernel/providerfs.mjs:180` was newer than the sentence citing it. The excuse EXPIRED in the
# merge that brought `bin/xray`'s rename to `bin/strace` together with P25: the sentence moved to
# `:480` and is now newer than the line it quotes, so neither arm calls it suspect. It is deleted
# rather than re-pointed, which is the whole value of the mechanism — if the condition returns, the
# row comes back as a NEW suspect and fails the run instead of sitting here excused.
# ...and the condition returned, which is what this row is. `USR_ENTRIES` gained a `bin/pdfview`
# row and a `share/sample.pdf` row, both above line 180, so the line P18 quotes is newer than the
# sentence quoting it once more. The anchor is excused and NOT re-pointed, for the reason above: a
# repointed anchor would destroy the example, the whole claim being that `:180` is the wrong line.
SUSPECT_ANCHORS = {
    "docs/PRACTICES.md:480":
        "P18's evidence list quotes a stale citation as an example of the defect it is about, so "
        "`src/kernel/providerfs.mjs:180` is deliberately the wrong address and this arm is "
        "reading a quotation rather than a claim.",
}


def blame_times(path, lines, unreadable):
    """author-time per requested line, in ONE git call.

    Per-line blame costs 13.8 s over this corpus against 0.14 s for the rest of the gate, which
    would make the cheap check nobody minds running into one they skip. Batched it is ~1 s.
    """
    if not lines:
        return {}
    args = ['git', 'blame', '--porcelain']
    for n in sorted(lines):
        args += ['-L', f'{n},{n}']
    args += ['--', path]
    r = subprocess.run(args, capture_output=True, text=True)
    if r.returncode != 0:
        # A BATCHED BLAME FAILS ENTIRELY IF ANY ONE `-L` IS OUT OF RANGE. `git blame` exits 128 for
        # the whole call, so returning {} here disabled the freshness arm for EVERY citation into
        # this file on account of one citation past EOF - and the gate still printed ok. Measured:
        # two citations into scripts/check.py went past EOF when the check bodies moved to
        # scripts/checks/, and the anchors this gate timed fell from 52 to 46 with no report.
        # Falling back to one call per line costs seconds on a path that is meant to be rare, and
        # it is what lets the unreadable lines be NAMED instead of taking the readable ones with
        # them.
        out = {}
        for n in sorted(lines):
            one = subprocess.run(['git', 'blame', '--porcelain', '-L', f'{n},{n}', '--', path],
                                 capture_output=True, text=True)
            if one.returncode != 0:
                unreadable.append((path, n, (one.stderr or '').strip().split('\n')[0]))
                continue
            out.update(_porcelain_times(one.stdout))
        return out
    return _porcelain_times(r.stdout)


def _porcelain_times(stdout):
    """line -> author-time, from one porcelain blame.

    Porcelain repeats a commit's header ONLY on its first line, so a second line from the same
    commit carries the sha and no `author-time`. Mapping line->sha and sha->time separately is
    what makes a batched blame equivalent to one call per line: parsing them together silently
    dropped 19 of 35 anchors, and the run still said ok.
    """
    by_line, by_sha, sha = {}, {}, None
    for line in stdout.split('\n'):
        m = re.match(r'^([0-9a-f]{40}) \d+ (\d+)', line)
        if m:
            sha = m.group(1)
            by_line[int(m.group(2))] = sha
        elif line.startswith('author-time ') and sha is not None:
            by_sha[sha] = int(line.split()[1])
    return {n: by_sha[s] for n, s in by_line.items() if s in by_sha}


def check_anchor_age(authored, ages=None):
    """Was the CITED LINE rewritten more recently than the sentence citing it?

    This reaches every anchor, where the identifier lookup reaches 8 of 35: it needs no name, only
    two timestamps. It is a SUSPICION and not a proof — a reworded line can leave a claim true — so
    a row may be excused in `SUSPECT_ANCHORS` with its reason, and a NEW one fails the run.

    `ages` overrides blame timestamps as `{path: {line: author_time}}`. The proof needs it to
    INJECT a suspect: asserting that a suspect already in the tree is still found passes only
    while a real defect exists, and went MISS the day one was fixed upstream.
    """
    want, suspects = {}, []
    for doc in authored:
        if not os.path.exists(doc):
            continue
        for n, text in enumerate(open(doc).read().split('\n'), 1):
            for m in ANCHOR.finditer(text):
                t, cited = m.group(1), int(m.group(2))
                if not os.path.exists(t) or 'webxp/' in t:
                    continue
                want.setdefault(doc, set()).add(n)
                want.setdefault(t, set()).add(cited)
    unreadable = []
    times = {f: blame_times(f, ls, unreadable) for f, ls in want.items()}
    for f, rows in (ages or {}).items():
        times.setdefault(f, {}).update(rows)
    seen = 0
    for doc in authored:
        if not os.path.exists(doc):
            continue
        for n, text in enumerate(open(doc).read().split('\n'), 1):
            for m in ANCHOR.finditer(text):
                t, cited = m.group(1), int(m.group(2))
                if not os.path.exists(t) or 'webxp/' in t:
                    continue
                dt, tt = times.get(doc, {}).get(n), times.get(t, {}).get(cited)
                if dt is None or tt is None:
                    continue
                seen += 1
                if tt > dt:
                    suspects.append((f'{doc}:{n}', f'{t}:{cited}'))
    return suspects, seen, unreadable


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
    drifted, judged, skipped = check_anchors(AUTHORED)
    suspects, timed, unreadable = check_anchor_age(AUTHORED)
    new_suspects = [(w, t) for w, t in suspects if w not in SUSPECT_ANCHORS]
    fixed_excuses = sorted(set(SUSPECT_ANCHORS) - {w for w, _ in suspects})

    for doc in missing_docs:
        print(f"  MISSING DOC  {doc}")
    for doc, target in sorted(set(broken)):
        print(f"  BROKEN       {doc} -> {target}")
    for path, n, why in sorted(set(unreadable)):
        print(f"  UNBLAMEABLE  {path}:{n} - {why}")
    for doc in unguarded:
        print(f"  UNGUARDED    {doc} is authored prose and no gate reads it")
    for doc in stale:
        print(f"  STALE EXCUSE {doc} is excluded for not being in {ROUTER}, which now names it")
    for doc, where, name, near in drifted:
        print(f"  DRIFTED      {doc} -> {where} names `{name}`, which is at :{near}")
    for where, target in new_suspects:
        print(f"  SUSPECT      {where} -> {target} was rewritten after the sentence citing it")
    for w in fixed_excuses:
        print(f"  FIXED EXCUSE {w} is excused as suspect and is no longer suspect")

    print(f"checked {checked} path references across {len(AUTHORED)} authored docs")
    print(f"line anchors: {judged} checked against the identifier each names, "
          f"{skipped} not checked (their sentence names no identifier)")
    print(f"             {timed} timed against the line each cites, "
          f"{len(SUSPECT_ANCHORS)} excused as known-suspect")
    if OWED:
        print("owed (referenced on purpose, not built yet): " + ", ".join(sorted(OWED)))
    for doc, why in sorted(NOT_AUTHORED.items()):
        print(f"not checked: {doc} — {why}")
    if sibling:
        parent = os.path.dirname(root)
        here = os.path.isdir(os.path.join(parent, 'webxp'))
        state = 'present' if here else 'NOT CLONED — see CLAUDE.md, Path conventions'
        print(f"sibling repo refs: {len(sibling)} into ../webxp ({state})")
    # `unreadable` fails the run. A citation git cannot blame is a citation this gate did not
    # check, and reporting ok over a line it could not read is the one outcome a harness must
    # never produce.
    if (broken or missing_docs or unguarded or stale or drifted or new_suspects
            or fixed_excuses or unreadable):
        print(f"FAIL: {len(broken)} broken, {len(missing_docs)} missing, "
              f"{len(unguarded)} unguarded, {len(stale)} stale excuse(s), "
              f"{len(drifted)} drifted anchor(s), {len(new_suspects)} new suspect(s), "
              f"{len(fixed_excuses)} fixed excuse(s), {len(unreadable)} unblameable line(s)")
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
    ('a line anchor that no longer points at what it names', 'DRIFTED', None),
    ('a citation whose target line was rewritten after it', 'SUSPECT', None),
    ('an excuse for an anchor that is no longer suspect', 'FIXED EXCUSE', None),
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

    # Move a REAL anchor and assert the report names that anchor, not merely some anchor. The
    # mutant walks the citation 5,000 lines off rather than inventing one, so it exercises the same
    # path a stale address takes: the identifier is still in the file, just nowhere near.
    victim, want = 'docs/DECISIONS.md', 'src/bin/files.mjs:487'
    moved = open(victim).read().replace('`' + want + '`', '`src/bin/files.mjs:5487`')
    drift, _, _ = check_anchors([victim], {victim: moved})
    ok = any(w == 'src/bin/files.mjs:5487' for _, w, _, _ in drift)
    print(f"  {'ok  ' if ok else 'MISS'}  {MUTANTS[4][0]} -> {MUTANTS[4][1]} "
          f"({[w for _, w, _, _ in drift]})")
    if not ok:
        missed.append(MUTANTS[4][0])

    # With the excuse withdrawn, the known-suspect anchor must be REPORTED as new. This asserts
    # the age test still reads two timestamps rather than having quietly stopped: a batched blame
    # parsed wrongly dropped 19 of 35 anchors and the run still said ok.
    base, timed, _ = check_anchor_age(AUTHORED)
    pair = None
    for doc in AUTHORED:
        if pair or not os.path.exists(doc):
            continue
        for n, text in enumerate(open(doc).read().split('\n'), 1):
            for m in ANCHOR.finditer(text):
                t, cited = m.group(1), int(m.group(2))
                if os.path.exists(t) and 'webxp/' not in t:
                    pair = (f'{doc}:{n}', t, cited)
                    break
            if pair:
                break
    suspects, _, _ = check_anchor_age(AUTHORED, {pair[1]: {pair[2]: 2 ** 40}})
    gained = sorted(set(suspects) - set(base))
    ok = timed > 0 and gained == [(pair[0], f'{pair[1]}:{pair[2]}')]
    print(f"  {'ok  ' if ok else 'MISS'}  {MUTANTS[5][0]} -> {MUTANTS[5][1]} "
          f"({timed} timed, gained={[w for w, _ in gained]})")
    if not ok:
        missed.append(MUTANTS[5][0])

    # An excuse for an anchor that is NOT suspect must refuse itself, so a fixed citation cannot
    # keep a stale exemption. The bogus row names a doc line nobody cites from.
    bogus = dict(SUSPECT_ANCHORS)
    bogus['docs/GLOSSARY.md:1'] = 'not suspect; this row exists only in the proof'
    fixed = sorted(set(bogus) - {w for w, _ in suspects})
    ok = fixed == ['docs/GLOSSARY.md:1']
    print(f"  {'ok  ' if ok else 'MISS'}  {MUTANTS[6][0]} -> {MUTANTS[6][1]} ({fixed})")
    if not ok:
        missed.append(MUTANTS[6][0])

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
