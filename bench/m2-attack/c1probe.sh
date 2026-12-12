#!/bin/bash
# Is the duplicate sequence number reachable in the CURRENT tree with the C1 fix undone?
set -u
SRC=/Users/chafyni/claude/web-os/.claude/worktrees/webos-impl
VENV=$SRC/.venv/bin/python
TMP=/Users/chafyni/.claude/jobs/e856c39e/tmp
FROM="$TMP/mut/${1:-m8a_seq_after_await}"
TAG="${2:-c1}"
DEST="$TMP/mut/vatk19"
rm -rf "$DEST"; mkdir -p "$DEST"
rsync -a --exclude .git --exclude .venv --exclude build "$FROM/" "$DEST/" || exit 9
python3 "$TMP/vattack19.py" || exit 9
cd "$DEST" || exit 9
"$VENV" bench/fs-core/probe.py --files 40 --json "$TMP/$TAG-vatk19.json" \
  > "$TMP/$TAG-vatk19.log" 2>&1
echo "=== $TAG probe exit $? ==="
