#!/bin/bash
# NEGATIVE CONTROLS for bench/edit-mode/probe.mjs.
#
# Each world is a MUTATED COPY of src/kernel/providerfs.mjs with one real property removed, and the
# probe is run against that copy. A control that left the probe green would mean the clause about
# that property asserts nothing. The copies go in a scratch directory and are deleted; the module
# under test is a `--module` argument precisely so this script can redirect it.
#
#   bash bench/edit-mode/control.sh
set -u
cd "$(dirname "$0")/../.." || exit 2
SRC=src/kernel/providerfs.mjs
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/src/kernel" "$WORK/src/fs"
# The copy imports its siblings by relative path, so the tree around it has to exist.
cp -R src/fs "$WORK/src/"
cp src/abi.mjs "$WORK/src/"
cp src/kernel/synth.mjs src/kernel/providers.mjs "$WORK/src/kernel/"

fail=0
world() {
  local name="$1" sed_expr="$2" expect_clause="$3"
  sed "$sed_expr" "$SRC" > "$WORK/src/kernel/providerfs.mjs"
  if cmp -s "$SRC" "$WORK/src/kernel/providerfs.mjs"; then
    echo "  BROKEN  $name: the mutation changed nothing, so this control tests nothing"
    fail=$((fail + 1))
    return
  fi
  out=$(node bench/edit-mode/probe.mjs --module "$WORK/src/kernel/providerfs.mjs" 2>&1)
  if echo "$out" | grep -q "^ RED  .*$expect_clause"; then
    echo "  ok      $name -> red on '$expect_clause'"
  else
    echo "  BROKEN  $name: expected a red on '$expect_clause'"
    echo "$out" | tail -5 | sed 's/^/            /'
    fail=$((fail + 1))
  fi
}

echo "worlds over a mutated $SRC:"

# 1. A flush that clears the dirty mark even when the write FAILED. This is the defect the whole
#    probe exists for: a save the disk never took would look saved, and the retry would never come.
world "flush-clears-on-failure" \
  's|      this.#onFlushFailed(row.path, (result \&\& result.why) \|\| "no reason given");|      this.#onFlushFailed(row.path, (result \&\& result.why) \|\| "no reason given"); this.#dirty.delete(key);|' \
  "a refused flush leaves the row DIRTY"

# 2. A flush that ignores the dirty set and writes on every close. Correct-looking, and it rewrites
#    every file a `grep` touches.
world "flush-every-close" \
  's|    if (!this.#dirty.has(key)) return 0;|    if (false) return 0;|' \
  "flushing a clean row sends nothing"

# 3. A mutation that does not mark its row, so nothing is ever flushed and every save is silently
#    dropped. Both marks go — `sed` matches one line at a time, so an expression spelling the
#    following `return` could not match and produced a control that changed nothing. The harness
#    above caught that as BROKEN, which is why the `cmp` guard is in it.
world "write-marks-nothing" \
  '/this\.#dirty\.add(this\.#key(rel));/d' \
  "a written row is dirty"

# 4. A row whose provider path is ignored, so bytes go to the tree name instead of the source path.
world "path-from-name" \
  's|      made.path = row.path ?? null;|      made.path = row.name;|' \
  "it went to the row.s provider path"

echo
if [ "$fail" -eq 0 ]; then
  echo "all worlds red where they should be"
else
  echo "$fail control(s) did not move the probe — those clauses assert nothing"
fi
exit "$fail"
