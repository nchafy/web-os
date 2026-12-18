#!/bin/bash
# Negative controls for bench/hostfs/probe.mjs, each a mutated copy of the subject.
# An inverted expectation proves a clause exists and nothing about whether it would catch a
# regression, so the subject is what moves: the probe takes `--module` for that reason.
set -u
cd "$(dirname "$0")/../.." || exit 2
SRC=src/kernel/providerfs.mjs
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/src/kernel" "$WORK/src/fs"
cp -R src/fs "$WORK/src/"
cp src/abi.mjs "$WORK/src/"
cp src/kernel/synth.mjs src/kernel/providers.mjs src/kernel/hostfs.mjs "$WORK/src/kernel/"
# `providerfs.mjs` imports the generated skel rows, so the mutated copy cannot load without
# them — and a probe that cannot load reports no red, which the guard below reads as a
# control that moved nothing.
mkdir -p "$WORK/src/skel"
cp src/skel/content.mjs "$WORK/src/skel/"

fail=0
world() {
  local name="$1" expr="$2" want="$3"
  sed "$expr" "$SRC" > "$WORK/src/kernel/providerfs.mjs"
  if cmp -s "$SRC" "$WORK/src/kernel/providerfs.mjs"; then
    echo "  BROKEN  $name: the mutation changed nothing, so this control tests nothing"
    fail=$((fail + 1)); return
  fi
  out=$(node bench/hostfs/probe.mjs --module "$WORK/src/kernel/providerfs.mjs" 2>&1)
  if echo "$out" | grep -q "^ RED  .*$want"; then
    echo "  ok      $name -> red on '$want'"
  else
    echo "  BROKEN  $name: expected a red on '$want'"
    echo "$out" | tail -4 | sed 's/^/            /'
    fail=$((fail + 1))
  fi
}

echo "worlds over a mutated $SRC:"

# 1. The defect this change closes: a created row gets no path, whatever the mount says.
world "created-row-has-no-path" \
  's|    row.path = this.#pathFor ? this.#pathFor(key) : null;|    row.path = null;|' \
  "a created row reaches the host"

# 2. The fix applied too widely: every mount derives a path, including `/usr`, whose derived path
#    `scripts/publish.py` never ships and the server refuses. This is the one a careless fix makes.
world "every-mount-derives" \
  's|this.#pathFor ? this.#pathFor(key) : null|key.replace(/^\\/+/, "") \|\| null|' \
  "a created /usr row reaches nothing"

# 3. Structure allowed to diverge: a host unlink removes the row and leaves the file on disk, so
#    the next mount brings it back — a delete that undoes itself.
world "host-unlink-diverges" \
  '/a host mount cannot delete yet; remove it on the host/d' \
  "a host unlink is refused"

echo
if [ "$fail" -eq 0 ]; then
  echo "all worlds red where they should be"
else
  echo "$fail control(s) did not move the probe"
fi
exit "$fail"
