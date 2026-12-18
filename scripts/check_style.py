#!/usr/bin/env python3
"""`docs/STYLE.md` has the shape that lets it be pruned, and the tree obeys it.

    scripts/check_style.py                 # lint the style file AND the tree
    scripts/check_style.py --count         # print the tree's totals, exit 0
    scripts/check_style.py --list S1       # every S1 violation, with addresses
    scripts/check_style.py --prove-failure # inject a violation per mutant, require each caught

The tree is not clean and cannot be made clean in one change: the counts in
`scripts/check_style_budget.json` are CEILINGS that may only fall. A change that raises one is a
reviewable diff, the way `scripts/check_floors.json` makes a lowered floor reviewable.
"""
from __future__ import annotations

import argparse
import datetime
import io
import json
import pathlib
import re
import subprocess
import tokenize
import sys

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parent
DOC = REPO / "docs" / "STYLE.md"
BUDGET = HERE / "check_style_budget.json"

REQUIRED = ("Why:", "Stale when:", "Added:")

RULE_RE = re.compile(r"^## (S(\d+)) — (.+)$", re.M)
RETIRED_RE = re.compile(r"^## Retired\s*$", re.M)

# ---------------------------------------------------------------------------
# S1, S3, S6: what the tree is scored on.
# ---------------------------------------------------------------------------

#: `I` is matched case-sensitively. Matching it case-insensitively reads every `for (let i = 0`
#: as a first-person pronoun and over-reports by roughly 2.7x (4136 against 1543, measured
#: 2026-12-11 over the same tree).
FP_CASED = re.compile(r"\bI\b|\bI'(?:m|ve|ll|d)\b")
FP_ANY = re.compile(
    r"\b(?:we|we're|we've|we'll|we'd|us|our|ours|ourselves|my|mine|myself|let's)\b", re.I)

#: Two or more consecutive all-capital words. An underscored identifier cannot match: `_` is a
#: word character, so `WITEM_TRAY` offers no word boundary after `WITEM`.
SHOUT = re.compile(r"\b[A-Z]{2,}(?:[ '](?:[A-Z]{2,}))+\b")

#: An RFC 2119 keyword is a keyword, not emphasis (S3). An acronym is not emphasis either.
SHOUT_EXEMPT = frozenset("""
MUST NOT SHOULD MAY SHALL REQUIRED OPTIONAL RECOMMENDED
ABI API CPU CSS CSP COOP COEP DOM DPR FD GPU HTML HTTP IO JS JSON MIME OS PID PNG POSIX RAM RGB
RGBA RPC SAB SVG TTY UI URL UTF VFS WASM WASI WM XDG EWMH ID OK TODO FIXME BSD GNU IEEE ISO RFC
NAME SYNOPSIS DESCRIPTION OPTIONS FILES ERRORS EXAMPLES NOTES BUGS AUTHORS STANDARDS HISTORY
SEE ALSO EXIT STATUS RETURN VALUE ENVIRONMENT CAVEATS CONFIGURATION LIBRARY ATTRIBUTES PARAMETERS
""".split())

MAX_COLS = 100

PROSE_EXT = frozenset({".md", ".txt"})
CODE_EXT = frozenset({".mjs", ".js", ".py", ".sh", ".html"})

#: A file whose subject genuinely is its authors, per S1's **Stale when**. Each row carries its
#: reason, because an exemption with no reason is a hole nobody can close.
#: Each row names the rules it is exempt from, never all of them, so an exemption cannot grow
#: into a file nobody scores. `("*",)` is the whole set and MUST carry a reason that says why.
EXEMPT = {
    "LICENSE": (("*",), "a licence is quoted verbatim and is not this project's prose"),
    "scripts/check_style.py": (
        ("S1", "S3"),
        "the scanner has to spell the pronouns and the shouted runs it hunts for, in `FP_ANY` and "
        "in `TREE_MUTANTS`. Scoring itself read 18 S1 violations, every one a fixture. S6 still "
        "applies: nothing about hunting a pronoun needs a long line"),
    "docs/STYLE.md": (
        ("S1", "S3"),
        "S1 has to name the pronouns it bans and S3 has to show a shouted run to ban it. Scoring "
        "the rule file read 25 S1 violations, every one a citation of the rule. S6 still applies"),
    "src/share/freedoom/COPYING.txt": (
        ("*",),
        "Freedoom's licence, quoted verbatim. A licence is not this project's prose and a project "
        "that reformatted the terms it ships under would be shipping different terms"),
    "src/skel/Desktop/AUTHOR.txt": (
        ("S1",),
        "the reader's own about-page, shipped to every visitor's desktop. Its SUBJECT is its "
        "author, which is S1's own `Stale when`, and an about-page written in the third person is "
        "not one. S6 still applies and the file is wrapped: a long line in `editor` needs "
        "horizontal scrolling, so wrapping it serves the reader rather than the house style"),
    "src/skel/Desktop/README.txt": (
        ("S1",),
        "the reader's own welcome note, shipped to every visitor's desktop, addressed from its "
        "author to a visitor. `AUTHOR.txt`'s reason, and S6 still applies for the same reason"),
    "src/share/freedoom/CREDITS.txt": (
        ("*",),
        "Freedoom's attribution list, quoted verbatim. `COPYING.txt` NAMES this file as the "
        "attribution the licence requires, so reflowing it to fit 100 columns would be editing an "
        "attribution document to suit a house style. Attribution a licence requires must not be "
        "coverable or dismissable, and silently rewrapping it is a quiet form of both"),
}


def exempt_from(path: str, rule: str) -> bool:
    row = EXEMPT.get(path)
    return bool(row) and (rule in row[0] or "*" in row[0])

LINE_COMMENT = {".mjs": "//", ".js": "//", ".py": "#", ".sh": "#"}
STRING_RE = re.compile(r"'(?:[^'\\]|\\.)*'|\"(?:[^\"\\]|\\.)*\"|`(?:[^`\\]|\\.)*`")
BLOCK_RE = re.compile(r"/\*.*?\*/|<!--.*?-->|\"\"\".*?\"\"\"", re.S)
HTML_TEXT_RE = re.compile(r">([^<>]{3,})<")
#: A verbatim quotation keeps its source's words (S1, S3). A markdown blockquote is one.
#:
#: The leading class is `[^\S\n]` and MUST NOT be `\s`. `\s` matches a newline, so with `re.M` the
#: `^` anchors on a blank line above the quote and `\s*` then eats the newline between them. The
#: substitution collapses a line and every address below the quote is reported one line early, one
#: per blockquote. Measured: `docs/designs/hybrid-guest.md` reported :377 and :378 for rows that
#: `grep -n` puts at :379 and :380. A lint pointing at the wrong line is the harness-honesty defect
#: `CLAUDE.md` §Verification names, so the newline count is asserted in `selftest`.
QUOTE_RE = re.compile(r"^[^\S\n]*>.*$", re.M)
URL_RE = re.compile(r"https?://\S+")

# ---------------------------------------------------------------------------
# S7's column bound. Stated in `docs/STYLE.md` since it was written and gated by nothing until now,
# which is why one page is 20 columns over it on 81 lines.
# ---------------------------------------------------------------------------

MAN_DIR = "src/doc/"
PTY = REPO / "src" / "kernel" / "pty.mjs"
_PTY_COLS = re.compile(r"\bcols:\s*(\d+)")


def man_cols() -> int:
    """S7's bound, read out of the pty rather than restated here.

    A page wraps at the terminal's width or it wraps twice, so the number is the pty's default
    `cols` and not a figure of this script's own. Derived and not copied, because a literal 80 in
    two files is how the two come apart: if the default moves, the bound moves with it and nothing
    has to remember that it should.
    """
    m = _PTY_COLS.search(PTY.read_text(encoding="utf-8"))
    if not m:
        # A refusal and never a default. A fallback here would score every page against a number
        # the kernel does not use, report clean, and mean nothing.
        raise SystemExit("check_style: no `cols:` default in %s, so S7 has no bound to apply"
                         % PTY.relative_to(REPO))
    return int(m.group(1))


#: The pages that are over the bound, named rather than counted, with what each owes.
#:
#: A count would say the tree owes 81 lines and not WHICH page owes them. Each entry is a ceiling
#: that may only fall, and it EXPIRES: a page that reaches zero overlong lines fails this gate
#: until its row is deleted. That is the difference between recorded debt and a stale allowance —
#: `scripts/publish.py`'s `UNFETCHED` carries the same shape for the same reason.
#:
#: THE EXPIRY AND THE DERIVED BOUND INTERACT IN ONE DIRECTION. If the pty's `cols:` default ever
#: RISES, every row here reaches zero overlong lines in that same commit, and a satisfied row must
#: be deleted or this gate fails — so one kernel line turns the gate red on every row at once. That
#: is the mechanism working and not a defect, but a reader meets it as "I broke the gate by editing
#: the pty", which is why the message below names the cause rather than only the row.
MAN_DEBT = {
    # Written to S6's 100 columns before S7 existed, and not reflowed here: its KEYS and FIELDS
    # tables indent continuations to column 21, so rewrapping the glosses changes what
    # `_doc_table_rows` in `scripts/check.py` parses, and that parse is asserted by `check_landing`
    # — a browser check this change cannot run. The rewrap is owed with that check beside it.
    "src/doc/strace.txt": 81,
}


def man_overlong(text: str, cols: int) -> list[int]:
    """Line numbers of a manual page over `cols`. No exemptions: a page is plain text that a pty
    wraps, so there is no fence, no table pipe and no URL to excuse. S6's exemptions are
    markdown's."""
    return [i for i, line in enumerate(text.splitlines(), 1) if len(line) > cols]


def lint_man_pages() -> list[str]:
    """Every page in `src/doc/` against S7's bound, and every debt row against its own expiry."""
    problems = []
    cols = man_cols()
    pages = sorted(p for p in tracked() if p.startswith(MAN_DIR) and p.endswith(".txt"))
    if not pages:
        return ["check_style: no pages under %s, so S7's column bound asserts nothing" % MAN_DIR]
    for p in pages:
        over = man_overlong((REPO / p).read_text(encoding="utf-8", errors="replace"), cols)
        allowed = MAN_DEBT.get(p)
        if allowed is None:
            if over:
                widest = max(len(l) for i, l in
                             enumerate((REPO / p).read_text(encoding="utf-8").splitlines(), 1)
                             if i in over)
                problems.append(
                    "S7: %s has %d line(s) over %d columns, widest %d. first at %s:%d"
                    % (p, len(over), cols, widest, p, over[0]))
        elif not over:
            problems.append(
                "S7: %s is listed in MAN_DEBT and is now within %d columns. Delete its row — a "
                "debt that outlives its subject is the stale allowance the row exists to avoid. "
                "If EVERY row is reported here at once, the cause is probably the pty's `cols:` "
                "default rising rather than the pages being rewrapped: the bound is read from "
                "%s, so one line there satisfies every row in the same commit"
                % (p, cols, PTY.relative_to(REPO)))
        elif len(over) > allowed:
            problems.append(
                "S7: %s has %d line(s) over %d columns against %d recorded. A debt row may only "
                "fall. first at %s:%d" % (p, len(over), cols, allowed, p, over[0]))
    return problems


#: S1 hunts pronouns, and three things that are not pronouns match its spelling of them. Each is
#: blanked before scoring rather than exempted per file, because all three recur tree-wide:
#:
#: - a URL path segment. `en-US` inside an MDN address matched `\bus\b` 123 times in
#:   `docs/research/` alone, and a URL MUST NOT be edited to satisfy a prose rule.
#: - `I/O`, and the `-I` flag this file is itself run with. 29 sites.
#: - ASCII microseconds. `260 us` is a unit, not `us`. 126 sites.
#:
#: 278 of 318 S1 hits in `docs/designs/` and `docs/research/` were one of the three, so the
#: unmasked count is not a work queue. Blanking preserves length, so addresses stay true.
S1_NOISE = re.compile(r"https?://\S+|\bI/O\b|(?<=\d)\s*us\b|(?<=\s)-I\b")

#: S1's own text exempts a cited quotation: the pronoun is the source's and MUST NOT be edited.
#: `QUOTE_RE` implemented that for a markdown blockquote only, so an INLINE quotation was still
#: scored — and a brief that asked for a zero S1 count got three recorded data paraphrased out of
#: `docs/CONSTRAINTS.md` to reach it: two verbatim bug reports ("I am unable to type into the
#: terminals", "I'm unable to open anything") and the literal file content a `mv` test wrote. All
#: three are restored, so the lint has to implement the exemption the rule states.
#:
#: Deliberately narrow: a double-quoted span on one line, 4 to 200 characters. A span longer than
#: that is prose someone quoted a paragraph of, and a span crossing a newline would swallow a whole
#: file between two unrelated quote marks. Single quotes are NOT a quotation mark here — they are
#: apostrophes in this corpus, and `don't` would open a span that never closes.
#: A backticked span is an identifier, a path or a literal, and never prose. `mine` as the content
#: a `mv` test wrote to a file scored as the pronoun; so would a variable named `my_buf`. Blanked
#: for S1 only — S3 and S6 still score a backticked span, because a shouted identifier is still
#: shouting and a long line is long whatever is on it.
S1_CODE = re.compile(r"`[^`\n]+`")

#: At most ONE newline, which is the bound that makes this safe. A span free to cross any number of
#: newlines swallows everything between two unrelated quote marks — on this corpus, most of a file.
#: One newline is exactly what a quotation wrapped by a reflow needs, and a run of unrelated quote
#: marks can then reach two lines and no further.
#:
#: The bound was raised from zero because a reflow multiplied the cost. At one newline it was a
#: single residual (`docs/CONSTRAINTS.md:2281`, "I'm / unable to open anything"); rewrapping
#: `MILESTONES.md` to 100 columns split fifteen more, including the owner's own verbatim requests,
#: and a rule that scores a quotation it exempts reports the source's words as the author's.
#:
#: The blanker MUST preserve newlines (`_blank_keeping_lines`), or a replacement shortens the file
#: and every address below the span is wrong.
S1_QUOTED = re.compile(r"\"[^\"\n]{0,200}(?:\n[^\"\n]{0,200})?\"")

#: The emphasised quotation, `*"…"*`, which is how this corpus quotes the owner. Its delimiter is
#: two characters and its halves are distinct, so unlike a bare `"` it cannot be confused with the
#: other end of itself, and it is safe across more than one newline. Measured over `MILESTONES.md`:
#: 24 such quotations, 14 of them wrapped, the longest over 3 newlines.
#:
#: Bounded at 1200 characters anyway, which is about twelve wrapped lines. The open and close
#: counts are not equal in this corpus — 26 against 27 — so one delimiter is unpaired, and an
#: unbounded span starting at it would swallow every quotation after it and the prose between them.
S1_EMPH = re.compile(r"\*\"(?:[^\"]|\n){0,1200}?\"\*")


def _blank_keeping_lines(m: "re.Match[str]") -> str:
    """A same-shape replacement: every character becomes a space, every newline stays a newline.

    Equal length and equal line count, so a line number and a column below the span are both
    still the file's own.
    """
    return "".join("\n" if c == "\n" else " " for c in m.group())


def _python_prose(text: str) -> list[tuple[int, str]]:
    """Comment and string tokens out of Python source, by the language's own tokenizer.

    `BLOCK_RE` DOES NOT WORK HERE AND THE FAILURE IS SILENT. It pairs `\"\"\"` delimiters with a
    non-greedy `.*?`, so the pairing is positional: delimiters 1-2, 3-4, 5-6. Inserting a literal
    anywhere re-pairs every delimiter after it, and a docstring's CONTENT swaps places with the
    code BETWEEN two docstrings. Measured on `scripts/check.py`: adding one `\"\"\"` pair moved S3
    from 3,028 to 3,785 with no shouted word added anywhere in the diff — 757 phantom runs, and
    the ceiling is a ratchet, so that reads as a prose regression a reviewer must explain.

    `tokenize` pairs delimiters the way Python does, so a literal is a literal. It raises on a
    file it cannot tokenize; the caller falls back rather than losing the file silently.
    """
    out: list[tuple[int, str]] = []
    for tok in tokenize.generate_tokens(io.StringIO(text).readline):
        if tok.type in (tokenize.COMMENT, tokenize.STRING):
            out.append((tok.start[0], tok.string))
    return out


def prose_lines(path: str, text: str) -> list[tuple[int, str]]:
    """The `(lineno, text)` pairs a human reads as prose, quotations removed.

    For `.md` and `.txt` that is every line. For code it is comment lines, string literals and
    HTML text nodes only, so a loop variable and an identifier are never scored.
    """
    ext = path[path.rfind("."):] if "." in path.rsplit("/", 1)[-1] else ""
    if ext in PROSE_EXT:
        # A MARKDOWN BLOCKQUOTE STRIPPER, AND IT MUST NOT REACH SOURCE. `QUOTE_RE` blanks any line
        # whose first non-space character is `>`, which in a `.py` file is a continuation line in
        # a comparison, not a quotation — blanking one breaks the indentation and `tokenize`
        # refuses a file that is valid Python (`bench/fs-core/probe.py`, measured). The blank keeps
        # the newline, so line numbers below it stay the file's own.
        return [(i + 1, ln) for i, ln in enumerate(QUOTE_RE.sub("", text).splitlines())]

    if ext == ".py":
        try:
            return _python_prose(text)
        except (tokenize.TokenError, IndentationError, SyntaxError) as exc:
            # LOUD, not a fallback to the broken pairing. A file this cannot read is a file whose
            # count would be a guess, and a guess inside a ratchet is worse than a refusal.
            raise SystemExit("check_style: cannot tokenize %s: %s" % (path, exc))

    out: list[tuple[int, str]] = []
    marker = LINE_COMMENT.get(ext)
    for i, line in enumerate(text.splitlines()):
        if marker:
            at = line.find(marker)
            if at >= 0:
                out.append((i + 1, line[at:]))
                continue
        frag = " ".join(STRING_RE.findall(line))
        if ext == ".html":
            frag += " " + " ".join(HTML_TEXT_RE.findall(line))
        if frag.strip():
            out.append((i + 1, frag))
    # Block comments are scored whole, attributed to their opening line. `.py` never reaches here.
    for m in BLOCK_RE.finditer(text):
        out.append((text.count("\n", 0, m.start()) + 1, m.group(0)))
    return out


#: A manual page's section heading is all capitals, alone on its line at column 0 (S7). That is
#: the format and not emphasis, so a line whose whole content is capitals is exempt under S7's
#: own shape. Emphasis is capitals INSIDE a sentence, which this still scores.
DOC_HEADING_RE = re.compile(r"^[A-Z][A-Z ,'-]*$")


def is_doc_heading(path: str, line: str) -> bool:
    return path.startswith("src/doc/") and bool(DOC_HEADING_RE.match(line.rstrip()))


def shouted(fragment: str) -> list[str]:
    """Shouted runs in `fragment`, with RFC 2119 keywords and acronyms discounted."""
    hits = []
    for run in SHOUT.findall(fragment):
        words = run.replace("'", " ").split()
        if all(w in SHOUT_EXEMPT for w in words):
            continue
        if not any(len(w) >= 4 and w not in SHOUT_EXEMPT for w in words):
            continue
        hits.append(run)
    return hits


def _assert_addresses_survive_a_quote() -> None:
    """An address MUST survive a blockquote, asserted at module load.

    `QUOTE_RE` carried `\\s*` and ate the newline above a quote, so every address below one was
    reported a line early. That is silent: the lint stays green and sends a reader to the wrong
    line. A mutant cannot catch it — a wrong address is not an uncaught violation — so the
    invariant is asserted here, where it refuses to load rather than reporting a number.

    The fixture needs the blank line above the quote. That blank line is the trigger: `^` anchors
    on it and `\\s*` reaches forward across the newline. Without it the old regex passed.
    """
    fixture = "first\n\n> quoted\n\nI am the hit\n"
    rows = prose_lines("fixture.md", fixture)
    at = [n for n, frag in rows if "I am the hit" in frag]
    if at != [5]:
        raise SystemExit(
            "check_style.py: a blockquote moves the addresses below it (hit at %s, want 5). "
            "QUOTE_RE's leading class must be [^\\S\\n] and not \\s." % at)
    if any("quoted" in frag for _, frag in rows):
        raise SystemExit("check_style.py: a blockquote's words are being scored as prose")


def _assert_a_python_literal_does_not_move_the_count() -> None:
    """Inserting a `\"\"\"` literal MUST NOT change what any other line scores, at module load.

    `BLOCK_RE` paired `\"\"\"` delimiters positionally with a non-greedy `.*?`, so one inserted
    literal re-paired every delimiter after it and a docstring's content swapped places with the
    code between two docstrings. Measured on `scripts/check.py`: a 354-line insert whose own diff
    contained no shouted word moved that file's S3 from 3,028 to 3,785, and the ceiling is a
    ratchet, so the phantom 757 read as a prose regression.

    A mutant cannot catch this. A mutant asks "is a violation reported"; this asks "does an
    unrelated edit change the report", which is a stability property and inverts the harness's
    question.

    NO SYNTHETIC FIXTURE REPRODUCES IT, AND SEVERAL WERE TRIED. A balanced insertion, a `\"\"\"`
    inside a single-quoted string, and a `/* */` inside a payload all left the pairing intact,
    because the re-pairing needs an odd delimiter somewhere upstream in a 24,000-line file. So the
    subject is the real file, which is always present and is where the defect was measured:
    `BLOCK_RE` produces a span that OPENS on the closing delimiter of `READ_M33` and runs 205
    lines and 12,116 characters forward to the next docstring, scoring that much ordinary Python
    as prose. The invariant is the thing that was violated: for a `.py` file, every fragment is a
    comment or a string token, and nothing else can be.

    The second half is the docstring itself. `S1_QUOTED` admits a zero-length span, so it once
    matched the first two characters of `\"\"\"` and left a lone quote behind, which turned
    `bench/fs-core/probe.py`'s module docstring into code and made `tokenize` refuse a file that
    is valid Python.
    """
    subject = REPO / "scripts" / "check.py"
    if subject.exists():
        text = subject.read_text(encoding="utf-8", errors="replace")
        tokens = {s for _, s in _python_prose(text)}
        stray = [(n, f) for n, f in prose_lines("scripts/check.py", text) if f not in tokens]
        if stray:
            n, f = stray[0]
            raise SystemExit(
                "check_style.py: %d of %d fragments from scripts/check.py are not Python tokens, "
                "so prose is being read out of code. First at line %d, %d chars: %r. `.py` must "
                "go through `tokenize`, never BLOCK_RE's positional pairing."
                % (len(stray), len(prose_lines("scripts/check.py", text)), n, len(f), f[:80]))
    doc = '"""M2: the proofs.\n\n    probe.py --files 200\n"""\n\nimport os\n'
    try:
        prose_lines("probe.py", doc)
    except SystemExit as exc:
        raise SystemExit(
            "check_style.py: a module docstring is being mangled before `tokenize` sees it, so a "
            "valid Python file is refused (%s). The quotation blankers are prose-only." % exc)


_assert_addresses_survive_a_quote()
_assert_a_python_literal_does_not_move_the_count()


def overlong(path: str, text: str) -> list[int]:
    """Line numbers over `MAX_COLS`, with S6's exemptions applied."""
    bad, in_fence = [], False
    for i, line in enumerate(text.splitlines(), 1):
        stripped = line.strip()
        if stripped.startswith("```"):
            in_fence = not in_fence
            continue
        if in_fence or stripped.startswith("|") or stripped.startswith(">"):
            continue
        if URL_RE.search(line):
            continue
        if len(line) > MAX_COLS:
            bad.append(i)
    return bad


def tracked() -> list[str]:
    """Every file git would keep: committed, staged, and new-but-not-ignored.

    `--others --exclude-standard` is why a NEW file is scored. Scoring only `ls-files` read a
    brand-new `src/bin/fbtest.mjs` as clean because it was not yet staged, which makes the check
    report success over prose it never looked at.
    """
    out = subprocess.run(
        ["git", "-C", str(REPO), "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
        capture_output=True, text=True, check=True).stdout
    return sorted({p for p in out.split("\0") if p})


def scan(paths: list[str] | None = None) -> dict[str, list[tuple[str, int, str]]]:
    """Every violation as `{rule: [(path, lineno, evidence), ...]}`."""
    found: dict[str, list[tuple[str, int, str]]] = {"S1": [], "S3": [], "S6": []}
    for p in paths if paths is not None else tracked():
        name = p.rsplit("/", 1)[-1]
        ext = p[p.rfind("."):] if "." in name else ""
        if ext not in PROSE_EXT | CODE_EXT and name not in ("LICENSE",):
            continue
        try:
            text = (REPO / p).read_text(encoding="utf-8", errors="replace")
        except (IsADirectoryError, FileNotFoundError, OSError):
            continue
        want1, want3 = not exempt_from(p, "S1"), not exempt_from(p, "S3")
        if want1:
            # QUOTATIONS ARE BLANKED BEFORE THE SPLIT, FOR PROSE ONLY, because a reflow wraps one
            # across a line and a per-fragment blank can only ever see a quotation that opens and
            # closes on one line — so rewrapping a file turned the source's words into the
            # author's. `_blank_keeping_lines` preserves every newline, so an address below a
            # blanked span is still its own.
            #
            # IT MUST NOT REACH SOURCE. `S1_QUOTED` admits a zero-length span, so it matches the
            # first two characters of a `\"\"\"` docstring and leaves one quote behind. That turned
            # `bench/fs-core/probe.py`'s module docstring into code and `tokenize` then refused a
            # file that is valid Python. A quotation in source is on one line or is the docstring
            # itself, so the per-fragment blank below is the whole need there.
            is_prose = (p[p.rfind("."):] if "." in name else "") in PROSE_EXT
            source = (S1_QUOTED.sub(_blank_keeping_lines,
                                    S1_EMPH.sub(_blank_keeping_lines, text))
                      if is_prose else text)
            for lineno, frag in prose_lines(p, source):
                blank = lambda m: " " * len(m.group())
                if not is_prose:
                    frag = S1_QUOTED.sub(blank, frag)
                clean = S1_CODE.sub(blank, S1_NOISE.sub(blank, frag))
                for m in FP_CASED.findall(clean) + FP_ANY.findall(clean):
                    found["S1"].append((p, lineno, m))
        if want3:
            for lineno, frag in prose_lines(p, text):
                if not is_doc_heading(p, frag):
                    for run in shouted(frag):
                        found["S3"].append((p, lineno, run))
        if not exempt_from(p, "S6"):
            for lineno in overlong(p, text):
                found["S6"].append((p, lineno, "%d columns" % len(text.splitlines()[lineno - 1])))
    return found


# ---------------------------------------------------------------------------
# docs/STYLE.md's own shape, on `check_practices.py`'s model.
# ---------------------------------------------------------------------------

def rules(text: str):
    """Each rule as `(number, title, body)`, body ending at the next rule or at §Retired."""
    retired_at = RETIRED_RE.search(text)
    limit = retired_at.start() if retired_at else len(text)
    found = [m for m in RULE_RE.finditer(text) if m.start() < limit]
    out = []
    for i, m in enumerate(found):
        end = found[i + 1].start() if i + 1 < len(found) else limit
        out.append((int(m.group(2)), m.group(3).strip(), text[m.end():end]))
    return out


def lint_doc(text: str) -> list[str]:
    problems: list[str] = []
    found = rules(text)
    if not found:
        return ["docs/STYLE.md carries no `## SN — ` rules at all"]

    seen: dict[int, str] = {}
    for number, title, body in found:
        tag = "S%d" % number
        if number in seen:
            problems.append("%s is used twice: %r and %r" % (tag, seen[number], title))
        seen[number] = title

        # The BOLDED form is required, not the bare words. A plain-text `Why:` satisfied the
        # presence test below and then missed the address test entirely, because the address test
        # splits on `**Why:**` and fell back to an empty string, which `if why` skipped. So a rule
        # whose reason was pure taste passed both tests. Carried in by imitation from
        # `scripts/check_practices.py`, where the same hole was found and fixed in e993332.
        for field in REQUIRED:
            if ("**%s**" % field) not in body:
                problems.append(
                    "%s (%s) has no bolded `**%s**` — %s"
                    % (tag, title, field,
                       "a rule nobody can retire will not be"
                       if field == "Stale when:" else
                       "a rule with no measurement is a preference"))

        why = body.split("**Why:**", 1)[1] if "**Why:**" in body else ""
        why = why.split("**Stale when:**", 1)[0]
        has_address = bool(re.search(
            r"(src/|www/|docs/|scripts/|bench/|README|CLAUDE|constraint \d+|check_[a-z0-9]+|"
            r"\d{4}-\d{2}-\d{2}|https?://|--prove-failure|--count)", why))
        if not why.strip():
            # Reached only when `**Why:**` is absent or empty. The missing-field problem above
            # already fired, so this adds the reason rather than a second copy of the complaint.
            problems.append(
                "%s (%s) has no reason to score: a `Why:` that is not bolded is not parsed, and an "
                "unparsed reason is never tested for an address" % (tag, title))
        elif not has_address:
            problems.append(
                "%s (%s) gives a reason with no address: name a path, a measurement, a check, a "
                "URL or a date, so a reviewer can tell whether it still holds" % (tag, title))

        added = re.search(r"\*\*Added:\*\*\s*(\d{4}-\d{2}-\d{2})", body)
        if "Added:" in body and not added:
            problems.append("%s (%s) has an `Added:` that is not an ISO date" % (tag, title))
        elif added:
            try:
                when = datetime.date.fromisoformat(added.group(1))
            except ValueError:
                problems.append("%s (%s) has an unparseable Added date" % (tag, title))
            else:
                if when > datetime.date.today():
                    problems.append("%s (%s) is dated in the future (%s)"
                                    % (tag, title, added.group(1)))

    retired_text = text[RETIRED_RE.search(text).start():] if RETIRED_RE.search(text) else ""
    for n in range(1, max(seen) + 1):
        if n not in seen and ("S%d" % n) not in retired_text:
            problems.append(
                "S%d is missing from the rules and from §Retired. A number is permanent: move the "
                "rule to §Retired with its date and reason rather than deleting it" % n)

    # Every rule the scanner scores MUST exist in the file, or the budget names a dead rule.
    for scored in ("S1", "S3", "S6"):
        if int(scored[1:]) not in seen:
            problems.append(
                "%s is scored against the tree by this script but has no rule in docs/STYLE.md"
                % scored)

    # A rule number cited in the prose MUST resolve. The first draft of this file cited S7 in
    # §Two departures while defining S1 through S6 only, and nothing caught it.
    cited = {int(n) for n in re.findall(r"\bS(\d+)\b", RULE_RE.sub("", text))}
    for n in sorted(cited - set(seen)):
        if ("S%d" % n) not in retired_text:
            problems.append(
                "S%d is cited in the prose but no such rule is defined or retired. A dangling "
                "rule number sends a reader looking for an obligation that is not there" % n)
    return problems


def lint_budget(found: dict[str, list], budget: dict) -> list[str]:
    """Score the tree against its ceilings, and the authored prose against its own tighter set.

    TWO scopes, because one ceiling over everything cannot hold a prose gain. The tree-wide figure
    moves whenever `src/`, `www/`, `scripts/` or `bench/` gains code, and a wording pass does not
    touch those: rebasing onto fifteen commits took S3 from 12,066 to 12,984 with no prose edited
    at all, which under a single ceiling is indistinguishable from giving the pass back. Measured
    on the same 45 authored `.md` files, that rebase moved the docs figures not at all.

    So `docs` is the gate on what a register pass owns, and the tree-wide one is the gate on the
    whole corpus. A doc regression has to clear the tighter number, whatever the code is doing.
    """
    problems = []
    for rule, hits in sorted(found.items()):
        ceiling = budget.get(rule)
        if ceiling is None:
            problems.append("%s has no ceiling in %s" % (rule, BUDGET.name))
            continue
        if len(hits) > ceiling:
            worst = hits[0] if hits else None
            where = " first at %s:%d (%s)" % worst if worst else ""
            problems.append(
                "%s is over its ceiling: %d violations against %d allowed.%s"
                % (rule, len(hits), ceiling, where))

    docs_ceilings = budget.get("docs")
    if not isinstance(docs_ceilings, dict):
        return problems + ["%s carries no `docs` ceilings, so a prose regression is only visible "
                           "against a tree-wide figure that code churn moves" % BUDGET.name]
    for rule, hits in sorted(found.items()):
        ceiling = docs_ceilings.get(rule)
        if ceiling is None:
            problems.append("%s has no `docs` ceiling in %s" % (rule, BUDGET.name))
            continue
        in_docs = [h for h in hits if h[0].endswith(".md")]
        if len(in_docs) > ceiling:
            worst = in_docs[0]
            problems.append(
                "%s is over its ceiling IN THE AUTHORED DOCS: %d against %d allowed. first at "
                "%s:%d (%s). The tree-wide figure can be green while this is red, which is the "
                "point of having both" % ((rule, len(in_docs), ceiling) + worst))
    return problems


#: What `--prove-failure` injects. Each row is `(name, needle, mutant)` and each MUST be caught
#: **by its own subject**: some reported problem MUST contain `needle`.
#:
#: The needle is the whole point of the row and MUST NOT be dropped. Scoring a mutant on "did
#: anything fail" accepts a failure for the wrong reason and prints a confident false claim.
#: Measured on this file: a mutant labelled "a reason with no address", injected as a rule carrying
#: no fields at all, failed only the dangling-citation test — and the gate reported it caught, so
#: the label was a fiction. The same defect was found the same day in `scripts/check_pages.py`,
#: where a poison with an unterminated string and no redeclaration at all made the gate print
#: "every module reported its injected redeclaration" and exit 0 (fixed in 69d978b).
DOC_MUTANTS = (
    ("a rule with no staleness test", "has no bolded `**Stale when:**`",
     "\n## S99 — a rule that can never be retired\n\nSomething MUST happen.\n\n"
     "**Why:** `src/nothing.mjs` did a thing on 2026-01-01.\n\n**Added:** 2026-01-01.\n"),
    ("a rule with no measurement", "has no bolded `**Why:**`",
     "\n## S99 — a preference wearing a rule's clothes\n\nSomething MUST happen.\n\n"
     "**Stale when:** never.\n\n**Added:** 2026-01-01.\n"),
    ("a reason with no address", "gives a reason with no address",
     "\n## S99 — a rule justified by taste\n\nSomething MUST happen.\n\n"
     "**Why:** it is simply better this way and everyone agrees.\n\n"
     "**Stale when:** never.\n\n**Added:** 2026-01-01.\n"),
    # The hole this one closes: an unbolded `Why:` satisfied the presence test and then missed the
    # address test, because the address test splits on `**Why:**` and fell back to an empty string.
    # So a reason of pure taste passed. Its needle is the unparsed-reason problem and not the
    # missing-field one, because the missing-field problem fires for the row above too.
    ("a reason that is not bolded, so nothing parses it", "has no reason to score",
     "\n## S99 — a rule whose reason is invisible to the scorer\n\nSomething MUST happen.\n\n"
     "Why: it is simply better this way and everyone agrees.\n\n"
     "**Stale when:** never.\n\n**Added:** 2026-01-01.\n"),
    ("a duplicated number", "is used twice",
     "\n## S1 — a second rule claiming a taken number\n\nSomething MUST happen.\n\n"
     "**Why:** `src/nothing.mjs`, 2026-01-01.\n\n**Stale when:** never.\n\n"
     "**Added:** 2026-01-01.\n"),
    ("a citation of a rule that does not exist", "S91 is cited in the prose",
     "\nA reader following S91 finds nothing, because there is no S91.\n"),
)

#: Prose mutants, scanned in memory. Each is one rule's violation and MUST be scored to it.
TREE_MUTANTS = (
    ("S1", "a first-person sentence",
     "doc.md", "We put the kernel in a Worker, because I measured the main thread.\n"),
    ("S1", "a first-person contraction in a comment",
     "mod.mjs", "// We'll reuse our own buffer here.\n"),
    ("S3", "a shouted run",
     "doc.md", "THE TREE MUST NOT BE EDITED while the suite is running.\n"),
    ("S6", "a line over the column limit",
     "doc.md", "x" * (MAX_COLS + 1) + "\n"),
)


# ---------------------------------------------------------------------------
# S3's autofix. The detector above is reused verbatim; only the editability test is new.
# ---------------------------------------------------------------------------

#: S3 is the one scored rule a machine can repair. S1 needs the sentence rewritten to lose a
#: pronoun and S6 needs it rewrapped, and both are judgement; de-shouting is a case transform over
#: a span the detector already located. So `--fix` takes S3 and refuses to pretend about the rest.
FIXABLE = ("S3",)

#: The verbs `NOT` may negate into an RFC 2119 keyword. Anything else before a capital `NOT`
#: makes it emphasis, which S3 scores.
MODAL_VERBS = frozenset({"MUST", "SHOULD", "MAY", "SHALL"})

#: A possessive `'S` immediately after a shouted run. One letter, so `SHOUT` cannot reach it.
POSSESSIVE = re.compile(r"'S\b")


def _verbatim_mask(text: str) -> bytearray:
    """True at every index inside a backtick or double-quote span, computed over the WHOLE file.

    A quoted span is a citation of someone else's text — a drawn column header, a served header
    value, an error string — so its capitals are the cited thing's and not this file's emphasis.
    Rewriting one leaves a comment that misquotes the code beside it, which no gate can catch
    because both sides read as prose.

    The parity is file-wide and MUST NOT be per line. A span that wraps is invisible to a per-line
    mask: `src/bin/strace.mjs:159` opens a backtick quoting the program's own `STEP SEQ PROCESS
    OPERATION RESULT us` header and closes it on the line below, so a per-line reader sees two
    unquoted fragments and rewrites the header's capitals in a comment that claims to quote them.
    """
    mask = bytearray(len(text))
    i, n = 0, len(text)
    delim = None
    while i < n:
        c = text[i]
        if delim is None:
            if c in "`\"":
                delim = c
                i += 1
                continue
            i += 1
            continue
        if c == "\\":
            mask[i] = 1
            if i + 1 < n:
                mask[i + 1] = 1
            i += 2
            continue
        if c == delim:
            delim = None
            i += 1
            continue
        mask[i] = 1
        i += 1
    return mask


def editable_spans(path: str, text: str) -> list[tuple[int, int]]:
    """The half-open character ranges `--fix` may rewrite, which is NOT what the gate scores.

    The two differ on purpose and the asymmetry is the design. `prose_lines` counts a string
    literal as prose, correctly: a drawn `"STEP"` header is text a reader sees, so it belongs in
    the S3 total. But the fixer may not touch it, because lowercasing it changes what the program
    PUTS ON SCREEN while leaving every gate green — the count falls and the product changes.

    So: a prose file is editable throughout, a code file only inside its comments, and in neither
    case inside a verbatim span. Everything refused here is reported for a human instead of being
    silently skipped.
    """
    ext = path[path.rfind("."):] if "." in path.rsplit("/", 1)[-1] else ""
    spans: list[tuple[int, int]] = []
    if ext in PROSE_EXT:
        spans.append((0, len(text)))
    else:
        marker = LINE_COMMENT.get(ext)
        if marker:
            at = 0
            for line in text.splitlines(keepends=True):
                found = line.find(marker)
                if found >= 0:
                    spans.append((at + found, at + len(line)))
                at += len(line)
        for m in BLOCK_RE.finditer(text):
            spans.append((m.start(), m.end()))
    return spans


def sentence_case(run: str, lead_capital: bool = False, prev_word: str = "") -> str:
    """`run` with its non-keyword words lowercased, byte for byte the same length.

    An RFC 2119 keyword and an acronym stay capital: they are why `shouted` discounts them, and
    lowercasing `MUST` inside a de-shouted phrase would delete an obligation. `lead_capital` keeps
    the first letter where the run opens a sentence.
    """
    out = []
    prev = prev_word
    for word in re.split(r"([ '])", run):
        if word in (" ", "'"):
            out.append(word)
            continue
        # `NOT` is half of a keyword, never a keyword alone. `MUST NOT` is an obligation and a
        # lone capital `NOT` is emphasis wearing one's clothes, so it is kept capital only where
        # the word before it is the verb it negates.
        keep = word in SHOUT_EXEMPT and not (word == "NOT" and prev not in MODAL_VERBS)
        out.append(word if keep else word.lower())
        prev = word
    new = "".join(out)
    if lead_capital and new and new[0].islower():
        new = new[0].upper() + new[1:]
    return new


def propose(paths: list[str] | None = None) -> tuple[list[tuple], list[tuple]]:
    """`(edits, refused)` for every S3 run in the tree, without writing anything.

    An edit is `(path, lineno, run, replacement, start)`; a refusal is `(path, lineno, run, why)`.
    """
    edits: list[tuple] = []
    refused: list[tuple] = []
    for path in sorted(paths if paths is not None else tracked()):
        name = path.rsplit("/", 1)[-1]
        ext = path[path.rfind("."):] if "." in name else ""
        if ext not in PROSE_EXT | CODE_EXT and name not in ("LICENSE",):
            continue
        if exempt_from(path, "S3"):
            continue
        p = pathlib.Path(path)
        if not p.is_absolute():
            p = REPO / path
        if not p.exists():
            refused.append((path, 0, "", "not on disk"))
            continue
        try:
            # STRICT, where `scan` reads with `errors="replace"`. A replacement character is fine
            # in a count and fatal in a rewrite: writing the decoded text back would replace every
            # undecodable byte with U+FFFD and silently corrupt the file.
            text = p.read_text(encoding="utf-8")
        except (UnicodeDecodeError, IsADirectoryError, OSError) as exc:
            refused.append((path, 0, "", "not readable as utf-8: %s" % type(exc).__name__))
            continue
        verbatim = _verbatim_mask(text)
        scored = {run for _, fragment in prose_lines(path, text) for run in shouted(fragment)}
        # The scan walks the EDITABLE spans and not `prose_lines`' fragments, because a block
        # comment is attributed to its opening line and its runs sit lines below — searching the
        # attributed line alone refused 4,145 repairable runs, all of them ordinary decoration.
        # `scored` keeps the gate as the authority on what counts: a run this would rewrite but
        # the gate does not score is not S3's business and is left alone.
        for lo, hi in editable_spans(path, text):
            for m in SHOUT.finditer(text, lo, hi):
                run, at = m.group(), m.start()
                # Absorb a trailing possessive. `SHOUT` needs `[A-Z]{2,}` per word, so the lone
                # `S` of `THE CONTROL'S OWN PAGE` ends the run at `CONTROL` and the apostrophe-S
                # is left behind: the rewrite reads `The control'S own page`, which is worse than
                # the shouting it replaced and is invisible to every gate, the count having
                # fallen. Three such strandings are already committed in this tree, one of them
                # from a different transform, so this is the class and not one slip.
                # `scored` is tested with the run the GATE saw, not the extended one: the gate
                # scores `THE SEARCH FIELD` and the possessive is this function's extension, so
                # testing membership with `...FIELD'S` matches nothing and skips every run that
                # carries one.
                base = run
                tail = POSSESSIVE.match(text, at + len(run), hi)
                if tail:
                    run = text[at:tail.end()]
                if at + len(run) > hi:
                    continue
                lineno = text.count("\n", 0, at) + 1
                if not shouted(base) or base not in scored:
                    continue
                if is_doc_heading(path, text[_offset_of_line(text, lineno):at + len(run)]):
                    continue
                if any(verbatim[i] for i in range(at, at + len(run))):
                    refused.append((path, lineno, run, "inside a verbatim quotation"))
                    continue
                new = sentence_case(run, opens_a_sentence(text, at), _word_before(text, at))
                if new == run:
                    refused.append((path, lineno, run, "every word is a keyword or an acronym"))
                    continue
                edits.append((path, lineno, run, new, at))
        # Every scored run this did not reach is rendered text: a string literal or an HTML text
        # node, which `prose_lines` counts and `editable_spans` refuses. Reported, never silent.
        reached = {e[2] for e in edits if e[0] == path} | {r[2] for r in refused if r[0] == path}
        for run in sorted(scored - reached):
            refused.append((path, 0, run, "outside a comment: it is rendered text"))
    return edits, refused


#: What ends a sentence, and the comment furniture that is not text. A run after any of these, or
#: at the start of its span, keeps its first capital — `/** THE SEARCH FIELD'S WIDTH` becomes
#: `/** The search field's width` and not `/** the search field's width`.
_SENTENCE_END = frozenset(".!?:;•")
_FURNITURE = frozenset(" \t\n*/#-|>—–(\"'`[")


def _word_before(text: str, at: int) -> str:
    """The capitalised word immediately before `at`, or "" if there is none."""
    m = re.search(r"([A-Z]{2,})[ ']$", text[max(0, at - 32):at])
    return m.group(1) if m else ""


def opens_a_sentence(text: str, at: int) -> bool:
    i = at - 1
    while i >= 0 and text[i] in _FURNITURE:
        if text[i] == "\n" and i > 0 and text[i - 1] == "\n":
            return True
        i -= 1
    return i < 0 or text[i] in _SENTENCE_END


def _offset_of_line(text: str, lineno: int) -> int:
    at = 0
    for _ in range(lineno - 1):
        nxt = text.find("\n", at)
        if nxt < 0:
            return at
        at = nxt + 1
    return at


def apply_edits(edits: list[tuple]) -> list[str]:
    """Write every edit, asserting each file's rewrite is case-only and the same length.

    The assertion is per FILE and after the fact, because that is the property a reviewer checks
    in the diff: equal line counts, equal bytes, same text lowercased.
    """
    problems: list[str] = []
    by_file: dict[str, list[tuple]] = {}
    for e in edits:
        by_file.setdefault(e[0], []).append(e)
    for path, group in sorted(by_file.items()):
        p = pathlib.Path(path)
        before = p.read_text()
        after = before
        for _, _, run, new, at in sorted(group, key=lambda e: -e[4]):
            after = after[:at] + new + after[at + len(run):]
        if len(after) != len(before) or after.lower() != before.lower():
            problems.append("%s: the rewrite is not case-only and byte-length identical, so it "
                            "was NOT written" % path)
            continue
        p.write_text(after)
    return problems


def _assert_the_fixer_refuses_rendered_text() -> None:
    """The fixer MUST NOT reach a string literal or a quotation, asserted at module load.

    Three fixtures, one per refusal. Without this the guard is an assertion over a constant: the
    transform runs, the count falls, and whether it rewrote a comment or a drawn header is
    invisible in a total.
    """
    import tempfile
    cases = [
        # SINGLE-quoted, so `_verbatim_mask` does not cover it and `editable_spans` is the only
        # guard on trial. A double-quoted literal is refused by both, which tests neither alone:
        # dropping the comment restriction still produced a refusal, and the control passed over
        # a tree where a fixer had been handed every string in the repository.
        ("a.mjs", "const COLS = [{ head: 'STEP SEQ PROCESS' }];\n", "outside a comment"),
        ("b.mjs", "/* drawn as `STEP SEQ PROCESS\n * OPERATION RESULT us` across the track. */\n",
         "verbatim"),
        ("c.mjs", "// THE SEARCH FIELD'S WIDTH, in css px.\n", None),
    ]
    with tempfile.TemporaryDirectory() as d:
        for name, body, want in cases:
            f = pathlib.Path(d) / name
            f.write_text(body)
            edits, refused = propose([str(f)])
            if want is None:
                if not edits:
                    raise SystemExit("check_style: the fixer proposes nothing for %s, so --fix "
                                     "cannot repair a plain comment at all" % name)
                continue
            if edits:
                raise SystemExit(
                    "check_style: the fixer would REWRITE rendered text in %s (%r). A string "
                    "literal and a quoted span are the program's output, not this file's "
                    "emphasis." % (name, edits[0][2]))
            if not any(want in why for *_, why in refused):
                raise SystemExit("check_style: %s was skipped without being reported as %s, and a "
                                 "silent skip is how a refusal becomes a wrong total"
                                 % (name, want))


_assert_the_fixer_refuses_rendered_text()


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--count", action="store_true",
                    help="print the tree's totals against their ceilings and exit 0")
    ap.add_argument("--list", metavar="RULE",
                    help="print every violation of RULE (S1, S3, S6) with its address")
    ap.add_argument("--prove-failure", action="store_true",
                    help="inject a violation per mutant and require each to be caught")
    ap.add_argument("--fix", action="store_true",
                    help="print the S3 de-shouting this would do; writes nothing without --apply")
    ap.add_argument("--apply", action="store_true",
                    help="with --fix, write the edits")
    ap.add_argument("paths", nargs="*",
                    help="with --fix, limit to these files (default: the whole tree)")
    args = ap.parse_args(argv[1:])

    if args.apply and not args.fix:
        print("--apply means nothing without --fix", file=sys.stderr)
        return 2

    if not DOC.exists():
        print("docs/STYLE.md is absent", file=sys.stderr)
        return 2
    text = DOC.read_text()
    if not BUDGET.exists():
        print("%s is absent, so nothing says what the tree is allowed" % BUDGET.name,
              file=sys.stderr)
        return 2
    budget = json.loads(BUDGET.read_text())

    if args.list:
        rule = args.list.upper()
        found = scan()
        if rule not in found:
            print("no such scored rule: %s (have %s)" % (rule, ", ".join(sorted(found))),
                  file=sys.stderr)
            return 2
        for path, lineno, evidence in found[rule]:
            print("%s:%d\t%s" % (path, lineno, evidence))
        print("\n%s: %d violation(s), ceiling %s" % (rule, len(found[rule]), budget.get(rule)))
        return 0

    if args.fix:
        edits, refused = propose(args.paths or None)
        for path, lineno, run, new, _ in edits:
            print("%s:%d\t%s\t->\t%s" % (path, lineno, run, new))
        print("\n%d edit(s) in %d file(s); %d run(s) refused"
              % (len(edits), len({e[0] for e in edits}), len(refused)))
        by_why: dict[str, int] = {}
        for *_, why in refused:
            by_why[why] = by_why.get(why, 0) + 1
        for why, n in sorted(by_why.items(), key=lambda kv: -kv[1]):
            print("  refused %4d  %s" % (n, why))
        if not args.apply:
            print("\nnothing was written. Re-run with --apply.")
            return 0
        problems = apply_edits(edits)
        for p in problems:
            print(p, file=sys.stderr)
        if problems:
            return 3
        print("\nwritten. The gate is the check, so run it: python3 scripts/check_style.py")
        return 0

    if args.count:
        found = scan()
        print("%-4s %-10s %-9s %s" % ("rule", "violations", "ceiling", "files"))
        for rule in sorted(found):
            files = len({p for p, _, _ in found[rule]})
            print("%-4s %-10d %-9s %d" % (rule, len(found[rule]), budget.get(rule, "—"), files))
        return 0

    if args.prove_failure:
        doc_problems = lint_doc(text)
        found = scan()
        if doc_problems:
            print("docs/STYLE.md does not lint clean, so the mutants below prove nothing:",
                  file=sys.stderr)
            for p in doc_problems:
                print("  - %s" % p, file=sys.stderr)
            return 2
        failures = 0
        for name, needle, mutant in DOC_MUTANTS:
            at = RETIRED_RE.search(text)
            spliced = (text[:at.start()] + mutant + "\n" + text[at.start():]
                       if at else text + mutant)
            caught = lint_doc(spliced)
            # Scored on its own subject. "Something failed" is not evidence this mutant was
            # caught: a mutant can fail a test it was not written for, and then the name printed
            # beside it is a fiction.
            onsubject = [p for p in caught if needle in p]
            if onsubject:
                print("  caught  %-38s %s" % (name, onsubject[0]))
            elif caught:
                print("  WRONG   %-38s failed, but for another reason: %s"
                      % (name, caught[0]), file=sys.stderr)
                failures += 1
            else:
                print("  MISSED  %-38s the linter accepted it" % name, file=sys.stderr)
                failures += 1

        for rule, name, fname, body in TREE_MUTANTS:
            tmp = REPO / ("__style_mutant__" + fname)
            tmp.write_text(body)
            try:
                hits = scan([tmp.name])[rule]
            finally:
                tmp.unlink()
            if hits:
                print("  caught  %-38s %s scored %s" % (name, rule, repr(hits[0][2])))
            else:
                print("  MISSED  %-38s %s scored nothing" % (name, rule), file=sys.stderr)
                failures += 1

        # S7's two mutants are not in TREE_MUTANTS because that list is scored through `scan`,
        # which reads the budget scopes. A page is scored by `lint_man_pages`, so its mutants have
        # to reach that function: one page over the bound, and one debt row whose subject has gone.
        page = REPO / MAN_DIR / "__style_mutant__.txt"
        for name, body, debt, needle in (
            ("a page over the column bound",
             "MUTANT\n\n" + "x" * (man_cols() + 1) + "\n", {},
             "line(s) over %d columns" % man_cols()),
            ("a debt row whose page is now clean",
             "MUTANT\n\nshort enough\n", {str(page.relative_to(REPO)): 3},
             "is now within %d columns" % man_cols()),
        ):
            page.write_text(body)
            keep = dict(MAN_DEBT)
            MAN_DEBT.clear()
            MAN_DEBT.update(debt)
            try:
                caught = [x for x in lint_man_pages() if needle in x]
            finally:
                page.unlink()
                MAN_DEBT.clear()
                MAN_DEBT.update(keep)
            if caught:
                print("  caught  %-38s %s" % (name, caught[0]))
            else:
                print("  MISSED  %-38s S7 scored nothing" % name, file=sys.stderr)
                failures += 1

        if failures:
            print("%d mutant(s) were not caught, so this linter has not been shown capable of "
                  "failing" % failures, file=sys.stderr)
            return 1
        print("\nall %d mutant(s) caught; docs/STYLE.md lints clean"
              % (len(DOC_MUTANTS) + len(TREE_MUTANTS) + 2))
        return 0

    problems = lint_doc(text)
    found = scan()
    problems += lint_budget(found, budget)
    problems += lint_man_pages()
    for p in problems:
        print("  - %s" % p, file=sys.stderr)
    if problems:
        print("style: %d problem(s)" % len(problems), file=sys.stderr)
        return 1
    print("docs/STYLE.md: %d rule(s), every one with a measurement and a staleness test"
          % len(rules(text)))
    print("the tree is within every ceiling: " + ", ".join(
        "%s %d/%s" % (r, len(found[r]), budget.get(r)) for r in sorted(found)))
    # S7 is named separately because it is not a ceiling. It is a bound with one recorded debt, and
    # a reader who cannot see the page count cannot tell "every page obeys it" from "no page was
    # read" — the two print the same silence.
    pages = [x for x in tracked() if x.startswith(MAN_DIR) and x.endswith(".txt")]
    print("S7: %d manual page(s) within %d columns, %d carrying recorded debt (%s)"
          % (len(pages) - len(MAN_DEBT), man_cols(), len(MAN_DEBT),
             ", ".join(sorted(MAN_DEBT)) or "none"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
