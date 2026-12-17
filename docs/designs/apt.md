# `apt` on web-os: the half that needs no network

> **Scope.** This designs the LOCAL half only. The remote half is blocked on connectivity this
> project does not have, and §9 leaves it an interface rather than a plan. A separate research unit
> is pricing connectivity; nothing here is designed around a guess about what it will conclude.
>
> **Two paths here do not exist yet**, and that is deliberate: `src/bin/apt.mjs` and
> `bench/m27-apt/` are what §10 proposes. Every other repo path in this document resolves on the
> tree it was written against, and the line numbers were checked against it. **`m27` is provisional**
> — M26 is the last landed milestone (`MILESTONES.md`), and whoever schedules this owns the number.

The owner: *"let's also look into implementing apt."*

**The answer in one paragraph.** `apt` is a resolver and an orderer; it is not an installer. The
installer already exists and is `dpkg` (M24). So the work is: read a `Packages` index out of a
directory, compare Debian versions correctly, walk `Depends` to a bounded, deterministic set, refuse
by name when that set cannot be closed, and hand each chosen `.deb` to `dpkg install` one process at
a time. None of that touches a socket. A repository mounted inside the read-only base — one more
row in `src/kernel/providerfs.mjs`'s `USR_ENTRIES`, beside the sample package already there — gives
a reader a real `apt install` with real dependency resolution and no connectivity at all.

---

## 1. The two halves, and which one is buildable today

| | The local half | The remote half |
| --- | --- | --- |
| **What it is** | read an index from a directory; resolve; order; install | `apt update`: fetch `Packages` and the `.deb`s over HTTP |
| **What it needs** | a `Packages` file, a version comparator, a bounded walk | a network transport and a way to verify what arrived |
| **Status** | buildable now; this document | **BLOCKED** |

The remote half is blocked by construction and not by effort:

- A program's realm has `fetch`, `XMLHttpRequest` and `WebSocket` **stripped before its text is
  evaluated** — `TARGETS` in `src/libos/lockdown.mjs`, three of the eleven rows, each with its own
  `why`. Adding one back is reverting M6.
- There are no socket syscalls. `src/abi.mjs` has no `socket`, `connect` or `send`, so there is no
  capability a process could be granted instead.
- The kernel could in principle fetch on a process's behalf — it already does, for provider mounts
  (`urlFor` in `src/kernel/providers.mjs`). That is a new privileged syscall with a new trust
  argument, and pricing it is the connectivity unit's job, not this one's.

**The seam is one line, and §9 states it.** `apt` reads an index from a PATH. Whatever answers the
connectivity question will put bytes at a path — a provider mount, or a kernel-side fetch writing
into `var/lib/apt/lists`. `apt`'s resolver does not change either way, and that is the whole reason
to draw the line here.

---

## 2. What exists, and the one defect in it

| Piece | Where | What it already does |
| --- | --- | --- |
| The `.deb` codec | `src/libos/deb.mjs` | `ar` + `ustar` + RFC822. Pure, no clock, no filesystem |
| The stanza parser | `src/libos/deb.mjs` | `parseControl` / `formatControl` / `parseStanzas` |
| The installer | `src/bin/dpkg.mjs` | `install` / `list` / `files` / `remove`, rooted by `-r` |
| The database | `<root>/var/lib/dpkg/status` | RFC822 stanzas, one per installed package |
| The sample repository directory | `/usr/share/archives/` | `hello_1.0-1.deb`, mounted read-only |
| The gates | `scripts/check.py` `check_m24`, `--negative no-install` | 29 driven clauses through a real `sh` |

`MILESTONES.md` §M24 names this gap itself: *"NO DEPENDENCIES, NO VERSIONS COMPARED, NO REPOSITORY.
`Depends` is parsed and ignored; installing twice is an upgrade by name and never by version order;
there is no `dpkg update` and nothing fetches."*

**And there is a defect behind that, which this design's first step removes.** `dpkg install`
reports `upgraded hello 0.9` when 0.9 is installed over 1.0-1 — the database is keyed by name only
(`src/bin/dpkg.mjs:168`, `db.stanzas.filter((s) => s.Package !== name)`), so a downgrade succeeds
and calls itself an upgrade. A reader is told their package moved forward while it moved back. That
is not a missing feature; it is a false success, and it is the thing a version comparator fixes
first.

**A second false success is in the same function.** `readDeb` returns `controlFiles`, and
`doInstall` ignores it. A `.deb` carrying a `postinst` therefore installs and reports success,
having run nothing — the reader gets a package that believes it was configured. §6.

---

## 3. The repository format: Debian's, because the parser is already written

A binary package index is a file of concatenated RFC822 stanzas, one per package. Stanzas are
separated by an empty line — *"The stanzas are separated by empty lines"*
([Debian Policy §5.1](https://www.debian.org/doc/debian-policy/ch-controlfields.html#syntax-of-control-files))
— and a continuation line *"must start with a space or a tab"* (same section). `parseStanzas` and
`parseControl` in `src/libos/deb.mjs` already implement exactly that, and `dpkg`'s own status
database is already the same format. **One parser, three readers: a package's `control`, the status
database, and now the index.** No new codec.

### The fields kept, and why each

The index's extra fields over a package's own `control` stanza are specified in
[Debian Repository Format §Packages](https://wiki.debian.org/DebianRepository/Format#A.22Packages.22_Indices).

| Field | Kept? | Source and reason |
| --- | --- | --- |
| `Package` | MUST | *"Each stanza shall begin with a `Package` field"* ([DebianRepository/Format](https://wiki.debian.org/DebianRepository/Format#A.22Packages.22_Indices)). It is the resolver's key |
| `Version` | MUST | Mandatory in a binary control file ([Policy §5.3](https://www.debian.org/doc/debian-policy/ch-controlfields.html#debian-binary-package-control-files-debian-control)). Without it there is nothing to compare |
| `Architecture` | MUST | Mandatory in §5.3. `all` is the only value this system has, and refusing anything else is cheaper than pretending to port |
| `Filename` | MUST | *"shall list the path of the package archive relative to the base directory of the repository"* ([DebianRepository/Format](https://wiki.debian.org/DebianRepository/Format#A.22Packages.22_Indices)). It is how a stanza becomes bytes |
| `Size` | MUST | *"shall be a strictly positive integer, given in decimal notation, without any leading zeroes"* (ibid.). A cheap pre-read bound: a `Filename` whose file is a different length is refused before it is parsed |
| `SHA256` | MUST, **recorded not verified** | *"At least one field providing a SHA2 hash shall be provided"* (ibid.). See the warning below |
| `Depends` | optional | [Policy §5.6.10](https://www.debian.org/doc/debian-policy/ch-controlfields.html#package-interrelationship-fields-depends-pre-depends-recommends-suggests-breaks-conflicts-provides-replaces-enhances), syntax in §7.1. The reason this milestone exists |
| `Pre-Depends` | optional, folded into `Depends` | §5.1 below |
| `Conflicts`, `Breaks` | optional | What makes the general problem hard (§5), so they MUST be read rather than ignored |
| `Maintainer`, `Description` | optional here | Mandatory in a package's own `control` (§5.3) and already carried through by `dpkg`. The index need not repeat them; `apt show` reads them from the `.deb` |
| `MD5sum`, `SHA1` | **refused** | Clients *"may not use the MD5Sum and SHA1 fields for security purposes"* (ibid.). A field present and unusable invites a reader to trust it |
| `Provides`, `Replaces`, `Recommends`, `Suggests`, `Enhances` | **out of scope** | §8 |
| `Description-md5`, `Installed-Size`, `Multi-Arch`, `Priority`, `Section` | ignored, preserved | Unknown fields MUST survive a read, as `orderedStanza` already does for the status database (`src/bin/dpkg.mjs:118`) |

**`SHA256` is required in the index and is not checked, and the program's own output MUST
say so.** The field is required now because adding it later is an index-format change, and a
repository written without it would have to be rewritten. It is not verified because hashing is
unmeasured here: `crypto` is **not** in `src/libos/lockdown.mjs`'s `TARGETS` (verified —
`grep -oE 'name: "[A-Za-z_]+"' src/libos/lockdown.mjs` lists eleven rows and none is `crypto`), so
the binding is probably present, but `crypto.subtle.digest` returns a **promise**, and constraint
318 measured that a promise does not settle in a process that is parked or spinning — only in an
awaited turn. `dpkg` and `apt` are synchronous programs. So a local hash check owes the same
measurement `bench/m23-blit/probe.py` made for `createImageBitmap`, in the same three process
states, before a line of it is written. Until then `apt` MUST print that the hash was recorded and
not verified. A field present but unchecked and unlabelled is the live-looking-button defect at a
new door.

### Where the repository is, and how it is named

The archive is a **flat repository**: the `Packages` index sits in the same directory as the
`.deb`s, with no `dists/` tree. `sources.list(5)` calls this an *exact path*: *"suite can specify an
exact path, in which case the components must be omitted and suite must end with a slash (/)"*
([sources.list(5)](https://manpages.debian.org/trixie/apt/sources.list.5.en.html)). The transport is
`file:`, which *"allows an arbitrary directory in the file system to be considered an archive"*
(ibid.).

So the one line is Debian's own, verbatim in form:

```
deb file:/usr/share/archives ./
```

- It lives at `<root>/etc/apt/sources.list`, under `dpkg`'s `-r` root, because `dpkg --root` is
  already this system's precedent for installing somewhere other than `/`
  (`src/bin/dpkg.mjs:10-14`).
- **If the file is absent, `apt` uses one built-in line naming the base's archive directory and
  SAYS it did.** A program that silently resolved against an empty source list would report "no
  such package" for every name in a working repository.
- **Any scheme other than `file:` is refused BY NAME**, saying there is no transport for it. That
  refusal is the remote half's placeholder, and it is better than a placeholder: a reader who writes
  `deb http://...` is told why it cannot work instead of getting an empty index.
- `/usr/share/archives/Packages` joins `USR_ENTRIES` as one more `DATA_MODE` row beside
  `share/archives/hello_1.0-1.deb`. That directory already exists and its own comment already names
  it as apt's cache analogue (`src/kernel/providerfs.mjs:108-111`).

**The index MUST be read under a declared byte ceiling.** `parseStanzas` splits a whole string, so
an index is a whole string in a process worker, and `MAX_INLINE` bounds a single `read` and not a
file. `APT_MAX_INDEX_BYTES` is the ceiling and an index over it is refused naming the ceiling and
the size found. A full Debian suite's index is far larger than any ceiling reasonable here, which is
one more reason the remote half is not a small extension of this one.

---

## 4. Version comparison: the one piece that is pure, and the two things a careful author gets wrong

A Debian version is `[epoch:]upstream_version[-debian_revision]`
([Policy §5.6.12](https://www.debian.org/doc/debian-policy/ch-controlfields.html#version)). The
epoch *"may be omitted, in which case zero is assumed"*; the string is broken apart *"at the last
hyphen"*; and *"first the epoch of each are compared, then the `upstream_version` if epoch is equal,
and then `debian_revision` if `upstream_version` is also equal"* (ibid.).

Each of the two version parts is compared by alternating runs:

> *"First the initial part of each string consisting entirely of non-digit characters is determined.
> These two parts (one of which may be empty) are compared lexically."* … *"These two steps
> (comparing and removing initial non-digit strings and initial digit strings) are repeated until a
> difference is found or both strings are exhausted."*
> — [Policy §5.6.12](https://www.debian.org/doc/debian-policy/ch-controlfields.html#version)

And the lexical comparison is not ASCII order:

> *"The lexical comparison is a comparison of ASCII values modified so that all the letters sort
> earlier than all the non-letters and so that a tilde sorts before anything, even the end of a
> part."* — ibid.

dpkg implements that modification as one integer map, which is the clearest statement of the rule
and the thing to transcribe ([dpkg 1.22.22, `lib/dpkg/version.c`, `order()`, lines
66-79](https://sources.debian.org/src/dpkg/1.22.22/lib/dpkg/version.c/)):

| Character class | `order()` returns |
| --- | --- |
| `~` | `-1` |
| end of part | `0` |
| digit | `0` (unreachable: the loop runs only while a side is a non-digit) |
| letter | its own code point (`'A'` 65 … `'z'` 122) |
| anything else | code point + 256 |

### Where it goes, and the line between the two modules

| Goes in `src/libos/deb.mjs` | Goes in `src/bin/apt.mjs` |
| --- | --- |
| `parseVersion`, `compareVersions`, `satisfies`, `parseRelations` | the resolver (§5) |
| what the strings MEAN — specified by Policy §5.6.12 and §7.1 | what this design chooses — specified by nobody |

`deb.mjs`'s subject is the package format, and Policy §5.6.12 and §7.1 are part of that format. A
resolution policy is not, and a module MUST have one subject. Two further facts settle it:

- **`env.deb` is already `Object.freeze({ ...deb })`** (`src/libos/process.mjs:258`), so anything
  added to `deb.mjs` reaches `dpkg` and `apt` with no plumbing. A program may import only
  `/src/abi.mjs` (`PROGRAM_IMPORTS`, `src/kernel/exec.mjs:42`, enforced with `-ENOEXEC`), and this
  is the established way round it.
- **`deb.mjs` is pure, so a comparator there is fuzzable in milliseconds under plain Node** — the
  same property that makes `scripts/fsfuzz.py` run 10,000 torn journals in about three seconds. A
  comparator is a total-order claim, and a total order is exactly what random input checks cheaply.

### Two findings from prototyping it, neither of which is recoverable by reading

Transcribed and run in a scratch directory outside the tree, against dpkg 1.22.22's `verrevcmp`.

**1. The digit run MUST be compared digit-wise after stripping leading zeros. A numeric parse is
wrong, and wrong silently.** Policy says *"the numerical values of these two parts are compared"*,
which reads like an invitation to `Number()`. Measured in Node:

```
17 digits: Number() distinguishes 99999999999999999 > 99999999999999998? false
16 digits: Number() distinguishes  9999999999999999 >  9999999999999998? true
2^53 = 9007199254740992 (16 digits)
```

So `1.99999999999999999` and `1.99999999999999998` compare **equal** under a numeric parse and
**greater** under dpkg's rule. `BigInt` is also correct and is still the wrong answer: it brings a
second numeric tower to a comparison that needs no arithmetic. dpkg's loop strips leading zeros,
then compares digits pairwise and remembers the first difference — no parse, no width limit, O(len).
Transcribe it.

**2. `1.0-0` equals `1.0`, and an author's intuition says otherwise.** The prototype's own test
vector asserted `>` and was the thing that was wrong: the leading-zero strip empties the `0`, an
absent digit part is numerically zero, and the two revisions are equal. Policy agrees with dpkg
here, by the same reading. **The symptom of getting it backwards is `dpkg install` reporting a
successful upgrade that changed nothing**, which is §2's defect in a new costume. It MUST be a
named clause, not a line in a vector table.

Also measured on the prototype, and worth keeping as clauses: antisymmetry held on all 13 documented
pairs (`1.0~rc1 < 1.0`, `1.0~~ < 1.0~`, `1.0a > 1.0`, `1.0+b > 1.0a`, `1.10 > 1.9`,
`1.007 == 1.7`, `1:1.0 > 2.0`, `0:1.0 == 1.0`, `1.0 < 1.0-1`), and **0 transitivity violations over
3,375 triples** of a 15-version sample. The sorted sample is the readable form of the whole rule:

```
0.9 ≤ 1.0~~ ≤ 1.0~ ≤ 1.0~rc1 ≤ 1.0 ≤ 1.0-0 ≤ 1.0-1 ≤ 1.0a ≤ 1.0+b ≤ 1.007 ≤ 1.7 ≤ 1.9 ≤ 1.10 ≤ 2.0 ≤ 1:0.1
```

### The relation grammar

All the relationship fields *"are a list of package names separated by commas"*, may carry *"lists
of alternative package names, separated by vertical bar (pipe) symbols"*, and *"may restrict their
applicability to particular versions of each named package"*, where *"the relations allowed are
`<<`, `<=`, `=`, `>=` and `>>`"*
([Policy §7.1](https://www.debian.org/doc/debian-policy/ch-relationships.html#syntax-of-relationship-fields)).
Policy no longer allows `<` and `>`; dpkg still accepts them with a warning (ibid., footnote).

`parseRelations("a (>= 1.0) | b, c")` → `[[{name:"a",op:">=",version:"1.0"}, {name:"b"}], [{name:"c"}]]`
— a conjunction of disjunctions, which is the field's actual shape. **`<` and `>` are refused by
name**, saying Policy removed them, because accepting a spelling with an ambiguous history is how a
repository comes to mean one thing here and another under dpkg.

---

## 5. The resolver: bounded, deterministic, and it refuses

**The general problem is NP-complete.** *"Dependency solving is a hard (NP-complete) problem in all
non-trivial component models due to either mutually incompatible versions of the same packages or
explicitly declared package conflicts"* — Abate, Di Cosmo, Gousios and Zacchiroli, *Dependency
Solving Is Still Hard, but We Are Getting Better at It*, SANER 2020,
[arXiv:2011.07851](https://arxiv.org/abs/2011.07851).

So the design MUST NOT be a solver. An unbounded search inside a process that holds only integers
(architecture rule, constraint 15) is a hang with **no error anywhere**: the process is spinning, so
it services no signal until syscall entry, and a reader sees a window that stopped. **A refusal that
names the unsatisfiable dependency beats a clever solver**, and it is also the only shape whose cost
can be written down.

### 5.1 The subset supported

| Field | Treatment | Reason |
| --- | --- | --- |
| `Depends` | fully: conjunction, disjunction, all five relations | the point of the milestone |
| `Pre-Depends` | **folded into `Depends`, identically** | §5.2 |
| `Conflicts`, `Breaks` | read, and a violation is a refusal naming both packages | they are half of what makes the problem hard; ignoring them means installing a set the repository says is broken |
| `Recommends`, `Suggests`, `Enhances` | never installed | §8 |
| `Provides`, `Replaces` | **out of scope**, refused if present on a chosen package | §8 |

### 5.2 `Pre-Depends` folds into `Depends`, and cycles are free — both for one reason

*"A `Depends` field takes effect only when a package is to be configured"*, and `Pre-Depends`
*"forces dpkg to complete installation of the packages named before even starting"* the declaring
package
([Policy §7.2](https://www.debian.org/doc/debian-policy/ch-relationships.html#binary-dependencies-depends-recommends-suggests-enhances-pre-depends)).
Both statements are about **configuration**, and there is no configuration step here: §6 bans
maintainer scripts, so "configured" has no referent. Unpack is the only phase, and `Depends` does
not constrain unpack at all.

Three consequences, and they are the load-bearing part of this section:

1. **Install ORDER is unconstrained BY `Depends`.** It is not unconstrained in general: `install1`
   clobbers (§8), so two packages owning one path give a result that depends on who went last. That
   is a file-overlap defect and `Replaces`' business, out of scope here — but the claim MUST be made
   about `Depends` and not about order as such. A deterministic order is still produced — so
   output is reproducible and a half-install is interpretable — but it is cosmetic, and the design
   MUST say so rather than imply a topological sort is a safety property. No SCC pass is needed.
2. **A dependency cycle is not an error.** Policy's rule is that a loop *"be broken at some point"*
   and that if a package in the loop has no `postinst` *"the cycle will be broken at that package"*
   (ibid.). Here **no** package has a `postinst`, so every cycle breaks trivially at every node. The
   resolver's visited set is the whole mechanism: a name already visited is not re-entered.
3. **`Pre-Depends` has nothing left to mean**, so it is read as `Depends`. Policy's one hard
   difference — *"`Pre-Depends` does not permit circular dependencies to be broken"*, and a cycle
   through one aborts the installation (ibid.) — is a statement about `postinst` ordering and is
   vacuous without scripts. **It MUST be stated in the program's output when a `Pre-Depends` is
   folded**, because a repository author wrote a stronger constraint than they will get.

### 5.3 The algorithm

Given a requested set `R` of names (optionally with relations), the installed set `I` from the
status database, and the index `X`:

1. **Index.** Parse `X` into `byName: name → [stanza]`, each list sorted **descending** by
   `compareVersions`. Cost `O(bytes + P log P)` for `P` stanzas.
2. **Queue** the requested terms. Maintain `chosen: name → stanza`, `visited: Set<name>`, and a
   `because: name → name` trail recording which package asked for each one.
3. **Dequeue** a term `(name, op, ref)`:
   a. If `name ∈ chosen`: if the chosen version satisfies the relation, continue. If it does not,
      **REFUSE**, naming the package, both relations, and both dependents out of `because`. This is
      the incompatible-versions case and it is a refusal, never a re-choice.
   b. If `name ∈ I` and the installed version satisfies the relation, mark it satisfied and do not
      re-install. Debian's own rule: all packages required *"will also be retrieved and installed"*
      ([apt-get(8)](https://manpages.debian.org/trixie/apt/apt-get.8.en.html)) — the ones that are
      not already there.
   b′. If `name ∈ I` and the installed version does NOT satisfy the relation, compare the two. If
      every candidate that would satisfy it is **older** than what is installed, **REFUSE**, naming
      the installed version, the relation and the dependent. This clause is not optional tidying: §8
      refuses downgrades, and without it a `Depends: x (<< 2.0)` against an installed `x 2.0` would
      fall through to 3c, pick `x 0.9` as "the newest candidate satisfying the relation", and
      silently downgrade — which is §2's defect re-entering through the resolver after the installer
      was fixed.
   c. Otherwise take the **first** (newest) candidate in `byName[name]` satisfying the relation. If
      there is none, **REFUSE**, naming the package, the relation, and the versions that were
      available. If `name` is not in the index at all, **REFUSE**, naming it and the source list it
      was looked for in.
   d. Add to `chosen`. If `|chosen| > APT_MAX_PACKAGES`, **REFUSE**, naming the ceiling and the
      count.
4. **Expand** the chosen stanza's `Depends` (plus folded `Pre-Depends`). For each conjunction term,
   evaluate alternatives **left to right** and enqueue the first that is satisfiable — by `chosen`,
   then by `I`, then by a candidate in the index. If none is, **REFUSE**, naming every alternative
   and why each failed. More than `APT_MAX_ALTERNATIVES` in one term is a refusal naming the
   ceiling.
5. **Conflicts.** After the set closes, check every chosen and installed package's `Conflicts` /
   `Breaks` against the whole set. A violation **REFUSES**, naming the two packages and the
   relation. It is checked after closure, not during, so the message names the final set rather
   than an intermediate one.
6. **Order.** Dependency-first where the graph is acyclic; a cycle is entered at its
   lexicographically lowest name. Deterministic, and cosmetic (§5.2).

**Left to right in step 4 is this design's declared rule and is not quoted from Policy.** Policy §7.1
specifies the syntax of alternatives and not a preference among them. The rule is declared so the
plan is reproducible; `--negative first-alternative-ignored` is what proves the program follows it.

### 5.4 The bound

No step revisits a choice. `visited` admits each name once, so:

```
O(bytes + P·log P  +  N · T · A · C)
```

`P` index stanzas, `N = |chosen| ≤ APT_MAX_PACKAGES`, `T` dependency terms per package,
`A ≤ APT_MAX_ALTERNATIVES`, `C` candidate versions per name. The `C` is a **linear scan**, not a
binary search: on a descending-sorted candidate list `>=` and `>>` are satisfied by the first
element, but `<<`, `<=` and `=` are not prefix queries over the relation being asked, and a scan is
both correct for all five and simpler than five cases. Space `O(P + N)`. **There is no
exponential term because there is no backtracking**, and the ceilings are named constants exported
from `src/bin/apt.mjs` so a bench probe asks rather than restates — `FILES_METRICS`' precedent.

**There is deliberately no depth ceiling.** The visited-set ceiling already bounds the walk, and one
knob SHOULD control one behaviour: a second ceiling for a case the first covers is a knob whose
off-switch is untestable.

### 5.5 What this costs, stated as a trade and not hidden

**The resolver is INCOMPLETE.** It will refuse requests that are satisfiable — any request whose
only solution needs an older version of something, or a different alternative than the first
workable one. That is the same incompleteness the SANER paper describes in real package managers
([arXiv:2011.07851](https://arxiv.org/abs/2011.07851)), arrived at deliberately rather than by
accident. The purchase is a bound that can be written down and a message that names the package a
reader has to deal with. **Every refusal MUST name a package, a relation and a dependent**, and
every refusal clause in the proofs MUST assert that name — otherwise "it refused" passes for a
resolver that refused for the wrong reason, which is the rule M3's `truncate` earned
(`docs/CONSTRAINTS.md`, and `errName` in `src/abi.mjs` is how an errno is named).

---

## 6. What `apt` MUST NOT do: maintainer scripts

A package's metadata may carry *"the package metadata files `preinst`, `postinst`, `prerm` and
`postrm`"*; they must be *"proper executable files"*, and if they are scripts *"they must start with
the usual `#!` convention"*
([Policy §6.1](https://www.debian.org/doc/debian-policy/ch-maintainerscripts.html)). They are
arbitrary code, run by the package manager, chosen by whoever built the package.

**`dpkg` does not run them and `apt` MUST NOT start.** There is no credible way to: a program's
realm is stripped before its text is evaluated and a program may import only `/src/abi.mjs`
(`PROGRAM_IMPORTS`, one entry), so running a `postinst` means handing a package's bytes to `sh` as a
new process — the installer electing to execute a stranger's program, inside a lockdown whose entire
point is that it did not.

**What that costs, exactly.** A package that needs a `postinst` is **not installable**. The honest
answer is to refuse it, and the refusal MUST come before a single file is written:

- `readDeb` already returns `controlFiles`, so the check is reachable today with no codec change.
- A `.deb` whose `control.tar` holds any of the four names is refused, **naming which script**, and
  nothing is unpacked.
- This is a **new refusal and a behaviour change to `dpkg`**: today such a package installs and
  reports success, having configured nothing (§2). A half-configured package that calls itself
  installed is worse than one that was refused, which is the same argument constraint 28 makes for a
  bad superblock mounting read-only rather than reseeding.

Also refused or absent, for the same reason — each is code or state this system cannot honour:
`conffiles` (no three-way merge, no prompt), triggers, diversions, and `update-alternatives`.
`Essential` is read and ignored, and `apt remove` says so if it removes one.

---

## 7. Where the state lives: one database, one writer

| Debian | Here | Note |
| --- | --- | --- |
| `/var/lib/dpkg/status` — *"Statuses of available packages. This file contains information about whether a package is marked for removing or not, whether it is installed or not, etc."* ([dpkg(1)](https://manpages.debian.org/trixie/dpkg/dpkg.1.en.html)) | `<root>/var/lib/dpkg/status` | exists; same format, one stanza per package, plus a `Files` field |
| `/var/lib/apt/lists/` — *"Storage area for state information for each package resource specified in sources.list(5)"* ([apt-get(8)](https://manpages.debian.org/trixie/apt/apt-get.8.en.html)) | **not created** | there is nothing to cache; the index is read where it lies |
| `/etc/apt/sources.list` | `<root>/etc/apt/sources.list` | §3 |
| `/var/cache/apt/archives` | `/usr/share/archives` | already the base's archive directory, and already documented as that analogue (`src/kernel/providerfs.mjs:108`) |

**`var/lib/apt/lists` MUST NOT be created by the local half.** An empty directory is a promise about
the remote half, and a reader who finds one reasonably concludes `apt update` exists.

### `apt` reads the database and never writes it

**Every mutation goes through `dpkg install` / `dpkg remove`, spawned as a real process, one per
package, in the plan's order.** `apt` reads the status file — through `env.deb.parseStanzas`, the
same parser, which is one definition with two readers and is fine — and writes nothing to it.

Why this and not the alternatives:

- **Rejected: `apt` writes the status database too.** Two writers of one RFC822 file is precisely
  the second-copy defect `CLAUDE.md`'s single-source table exists to prevent. The half-install
  report, the `orderedStanza` unknown-field rule and the corrupt-database refusal
  (`src/bin/dpkg.mjs:99-107`) would each need a second implementation, and the two would diverge
  invisibly — a status file written by one and read by the other, with nothing to say which wrote it.
- **Rejected: `apt` as extra verbs on `dpkg`.** It avoids the spawn, and it makes one program both
  the resolver and the installer, with the resolver's ceilings and the installer's filesystem
  failures in one return value. It is also not what the owner asked for: `apt` and `dpkg` are two
  programs on every system this is imitating, and `apt` calling `dpkg` is how it works there.
- **Accepted cost:** one process per installed package, and `apt` must read `dpkg`'s exit status
  (and stdout, through a pipe) to report a failure. The spawn and pipe machinery exists. The gain is
  that `dpkg` is the single writer **by construction** rather than by discipline.

### One move this forces

`STATUS_REL = "var/lib/dpkg/status"` is a module `const` in `src/bin/dpkg.mjs:40`. A second reader
means it MUST move to `src/libos/std.mjs`, beside `APPLICATIONS_REL` (`src/libos/std.mjs:422`) and
for the same reason — userland's convention, needed by more than one program. That is the precedent
`CLAUDE.md` already names as owed for `BIN_NAME` and `binDirIn`. It is a small, independently
checkable step and it is step 0 of §10.

---

## 8. Explicitly out of scope

Each line is a refusal with a reason, not an omission.

- **`apt update` and every network transport.** §1. A non-`file:` scheme in `sources.list` is
  refused by name.
- **Hash verification.** §3. The field is required and recorded; verifying it owes the
  parked/spinning/awaiting measurement constraint 318 forces, with
  `bench/m23-blit/probe.py` as the precedent to copy.
- **Signature verification** (`Release`, `InRelease`, `Release.gpg`). No OpenPGP implementation, and
  no sourced plan for one. A repository here is a directory inside the read-only base, so the trust
  question is the base's and not apt's — **which stops being true the moment the remote half lands**,
  and that is one of the things the connectivity unit must price.
- **`Provides` (virtual packages).** A `Depends: awk` cannot be satisfied. Omitted because it
  multiplies the alternative space the §5.4 bound is written over, and because nothing in the base
  provides a virtual today. Adding it is one map (`virtual → [providers]`) and one more clause in
  step 4; it is named as a later step, not scheduled.
- **`Replaces` and file overwriting between packages.** `install1` clobbers
  (`src/bin/dpkg.mjs:71-88`); two packages owning one path is undetected. Detecting it needs a
  path→package index the status database does not have.
- **`Recommends`, `Suggests`, `Enhances`.** Never installed. apt has `--no-install-recommends` and
  the configuration item `APT::Install-Recommends`
  ([apt-get(8)](https://manpages.debian.org/trixie/apt/apt-get.8.en.html)); **No source was found for
  apt's shipped default**, so this is stated as this design's behaviour and not as a
  departure from apt's.
- **Downgrades, pinning, `apt-mark`, holds.** `apt install` refuses to install an older version than
  the one recorded, naming both. A deliberate downgrade needs `dpkg -r` directly.
- **Multiple architectures.** `Architecture` must be `all`; anything else is refused naming the
  value. `any`, `all`, `source` and wildcards are specified
  ([Policy §5.6.8](https://www.debian.org/doc/debian-policy/ch-controlfields.html#architecture)) and
  this system has exactly one architecture, so the others have nothing to select between.
- **Long options.** `std.getopt` (`src/libos/std.mjs:222-255`) parses single letters and `--` only.
  `apt install -s -y NAME` works; `apt --no-install-recommends` cannot be spelled. Extending
  `getopt` is its own change and MUST NOT ride along inside this one.
- **A reader seeing a new program in the start menu without reloading.** M24's existing gap: the
  desktop process reads the applications directory at start-up (`MILESTONES.md` §M24). `apt` makes
  it reachable more often; it does not make it worse and it does not fix it.

---

## 9. The remote half, as an interface left open

Four things, and all four are free:

1. **`apt` reads an index from a PATH and never fetches.** Whatever lands connectivity lands bytes
   at a path. The resolver, the comparator and the installer are unchanged by where those bytes came
   from.
2. **`sources.list` is parsed, with `file:` the only accepted scheme and every other one refused by
   name.** Adding a scheme is adding a row, not editing the resolver.
3. **`SHA256` is already required in the index**, so the index format does not change when
   verification arrives. Only the verifier does, and it owes a measurement first (§3).
4. **`var/lib/apt/lists` is named here and not created.** It is where a fetched index would land,
   which is what makes `apt update` a new writer of an existing path rather than a new layout.

**What MUST NOT be assumed:** whether the transport is a kernel syscall, a provider mount, or
something else; whether a process ever gets `fetch` back (it should not); and whether a hash can be
computed in-process at all. Those are the connectivity unit's to answer.

---

## 10. The order the work lands in

Each step is independently checkable and each owes a proof and a negative control, because a
milestone without a failing-capable check is not done. A control MUST move a **named subset** of
expectations, declared in its `Expect(failed=..)`; a control satisfied by any failure verifies
nothing.

### Step 0 — move `STATUS_REL` to `src/libos/std.mjs`

The one-line move §7 forces, before there is a second reader.

- **Proof:** `scripts/check.py --only m24` stays 29 of 29, unchanged. `grep -c STATUS_REL
  src/bin/dpkg.mjs` is 0.
- **Negative control:** none, and that is the correct answer. A one-line move behind a passing check
  MUST NOT get one; the tokens buy nothing.

### Step 1 — refuse a package carrying a maintainer script

- **Proof:** `bench/m24-dpkg/mkdeb.mjs` writes a `.deb` with a `postinst` in `control.tar`.
  `dpkg install` refuses, **naming `postinst`**, exit non-zero, **and the payload path is still
  ENOENT** — two clauses, because "it refused" and "it wrote nothing" are two facts and the second
  is the one §6 is about.
- **Negative control** `--negative script-ignored`: the guard removed. Moves exactly the refusal
  clause and the nothing-was-written clause. **Every M24 clause MUST hold** — the sample package
  carries no scripts — and that narrowness is the declaration to check first.

### Step 2 — `compareVersions` in `src/libos/deb.mjs`, and no silent downgrade

- **Proof A, under plain Node** (`bench/m27-apt/vercmp.mjs`, milliseconds, no browser): the 13
  documented pairs from §4, each with its policy justification; antisymmetry on every pair;
  transitivity over all triples of the sample; **the 17-digit clause** (`1.99999999999999999 >
  1.99999999999999998`); **the `1.0-0 == 1.0` clause**; and a fuzz pass over random version strings
  from Policy §5.6.12's permitted alphabet asserting antisymmetry and transitivity — the
  `scripts/fsfuzz.py` shape, for the same reason.
- **Proof B, driven through `sh`:** `dpkg install hello_0.9.deb` after `1.0-1` refuses, naming both
  versions, and `dpkg list` still shows `1.0-1`.
- **Negative control** `--negative vercmp-numeric`: the digit run compared with `Number()`. Moves
  **only the 17-digit clause**. A control this narrow is the point — it is what shows that clause is
  coupled to the rule and not to the comparator in general.
- **Negative control** `--negative downgrade-silent`: the version check removed, so `dpkg` reports
  `upgraded` while installing 0.9 over 1.0-1. Moves Proof B's two clauses; every Proof A clause
  holds.

### Step 3 — the index: `apt list` and `apt show`, nothing installed

`/usr/share/archives/Packages` joins `USR_ENTRIES`; `<root>/etc/apt/sources.list` is parsed.

- **Proof, driven through `sh`:** `apt list` names the sample package and its version; a stanza
  missing `Filename` is refused **naming the field**; an `MD5sum`-only stanza is refused naming the
  field and the policy reason; a `deb http://...` line is refused **naming the scheme**; an index
  over `APT_MAX_INDEX_BYTES` is refused naming the ceiling and the size; an absent `sources.list`
  falls back to the built-in line **and says so**; and `apt show` prints that the hash was recorded
  and **not verified**.
- **Negative control** `--negative no-index`: a `repo_fixture` dropping the `Packages` row from
  `USR_ENTRIES`. `apt list` must refuse ENOENT **saying where it looked**. Moves the index clauses;
  every `dpkg` clause and every refusal clause that needs no index must hold.

### Step 4 — the resolver, pure, with `apt install -s`

`-s` is apt's own simulate flag ([apt-get(8)](https://manpages.debian.org/trixie/apt/apt-get.8.en.html)).

- **Proof, under plain Node** through `bench/m20-verbs/loader.mjs` — so the probe imports **the
  program that ships** rather than a rewritten copy — over hand-built indices: a chain; a diamond; a
  **cycle**, which MUST resolve and not refuse (§5.2); a disjunction whose first alternative is
  absent and whose second is taken; a relation no candidate satisfies, refused naming the relation
  and the versions available; a name absent from the index, refused naming it and the source list;
  two dependents needing incompatible versions, refused **naming both dependents**; a `Conflicts`
  violation, refused naming both packages; **a relation satisfiable only by a version older than the
  installed one, refused naming the installed version** (§5.3 b′); and the three ceilings, each
  refused naming itself.
- **Proof, driven:** `apt install -s` prints the plan and **changes nothing** — the status database
  byte-identical afterwards.
- **Negative control** `--negative resolver-unbounded`: `APT_MAX_PACKAGES` removed. Moves **only**
  the chosen-set ceiling clause.
- **Negative control** `--negative first-alternative-ignored`: alternatives taken newest-first
  instead of left to right. Moves **only** the disjunction clause, which is what proves §5.3's
  declared rule is the one the program follows.

### Step 5 — `apt install` for real

- **The fixture is the hard part and it decides whether the control means anything.** A run-time
  dependency between two programs **is not expressible in this system**: a program may import only
  `/src/abi.mjs`, there is no dynamic linker, so `b` runs whether or not `a` is installed. A control
  that removed `a` and asserted `b` fails would be asserting nothing. So the dependency MUST be
  made real through **data**: package `a` installs `usr/share/b/greeting.txt`, and package `b` is a
  program that reads it and exits non-zero naming ENOENT without it. Then the dependency is felt and
  not merely recorded.
- **Proof, driven through `sh`:** `b` cannot run before anything is installed (the clause that makes
  the rest evidence — M24's own shape); `apt install b` installs **both**; `dpkg list` names both
  with their versions; `b` runs by name and prints the greeting; the order printed matches the order
  `dpkg` was spawned in.
- **Negative control** `--negative no-deps`: the resolver returns only the requested package. Moves
  the clause that `a` is listed **and** the clause that `b` prints the greeting — the second only
  because the fixture made the dependency real. Must hold: `b` is listed, and `b` is on disk.

### Step 6 — `apt remove`, with a reverse-dependency check

- **Proof:** removing `a` while `b` depends on it is refused **naming `b`**; `a` is still on disk and
  still listed; `apt remove b a` succeeds in that order; `-f` removes `a` anyway and **says what it
  broke**.
- **Negative control** `--negative no-reverse-check`: the check removed, so `a` goes and `b` is left
  broken. Moves the refusal clause and the still-on-disk clause; every forward-install clause holds.

### Named, not scheduled

`Provides` (§8), and the install-then-restart gap in the start menu (M24's, not this one's).

---

## 11. What is unsourced, and what is unmeasured

- **apt's shipped default for `APT::Install-Recommends`** — not sourced. apt-get(8) documents the
  flag and the item and not the default, so §8 states this design's behaviour without claiming it
  departs from apt's.
- **Whether `crypto.subtle` is reachable in a stripped process realm, and whether its promise
  settles** — unmeasured. `crypto` is not in `TARGETS`, verified by grep; everything past that is
  constraint 318's question and owes constraint 318's measurement.
- **The size of a real Debian suite's `Packages` index** — not sourced, so §3 says only that it
  exceeds any ceiling reasonable here and names no number.
- **The original NP-completeness result** — this document cites the SANER 2020 paper's own statement
  ([arXiv:2011.07851](https://arxiv.org/abs/2011.07851)) and no earlier source, because the paper
  states it without citing one and the primary result is unconfirmed here.
- **Everything in §4's measured block was run in a scratch directory outside this tree and is not a
  committed harness.** It becomes one in step 2, and until then the figures are a prototype's and
  should be re-derived by the clauses rather than trusted from here.
