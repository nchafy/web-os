#!/bin/sh
# IS IT A `.deb`, OR A LOOKALIKE? THE SYSTEM'S OWN TOOLS DECIDE.
#
#     sh bench/m24-pkg/crosscheck.sh
#
# `bench/m24-pkg/codec.mjs` round-trips `src/libos/deb.mjs` against itself, and a codec that is
# wrong in the same way twice round-trips perfectly. So the claim in that file's header — that this
# writes Debian's container and not an imitation of it — is only testable by a reader that was not
# written here.
#
# `ar` and `tar` are POSIX tools present on macOS and on every Linux. `dpkg-deb` is NOT assumed:
# it is not on a Mac, so it is used only when it happens to be there and its absence is reported
# rather than skipped silently.
#
# EXIT 0 only if every available reader agreed. A missing tool is named, never passed over.
set -eu

cd "$(dirname "$0")/../.."
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

echo "writing a package with src/libos/deb.mjs ..."
# THE FIXTURE TREE, with its MODES set on disk: `mkdeb.mjs` takes the mode from the file, so the
# chmod here is what makes the package claim 0o755 for the program.
mkdir -p "$WORK/root/usr/bin" "$WORK/root/usr/share/applications"
printf '#!/bin/sh\necho hello\n' > "$WORK/root/usr/bin/hello"
chmod 755 "$WORK/root/usr/bin/hello"
printf '[Desktop Entry]\nType=Application\nName=Hello\nExec=hello\n' \
  > "$WORK/root/usr/share/applications/hello.desktop"
chmod 644 "$WORK/root/usr/share/applications/hello.desktop"
cat > "$WORK/control" <<'CTL'
Package: hello
Version: 1.0-1
Architecture: all
Maintainer: web-os
Description: a cross-check fixture
 with a continuation line
CTL
node bench/m24-pkg/mkdeb.mjs "$WORK/hello.deb" "$WORK/control" "$WORK/root"
ls -l "$WORK/hello.deb"

fail=0

echo
echo "1. can the system's ar LIST it?"
if ar t "$WORK/hello.deb"; then
  members="$(ar t "$WORK/hello.deb" | tr -d ' ' | tr '\n' ' ')"
  case "$members" in
    "debian-binary control.tar data.tar ") echo "   members and ORDER are a .deb's" ;;
    *) echo "   WRONG member list or order: $members"; fail=1 ;;
  esac
else
  echo "   ar refused the archive"; fail=1
fi

echo
echo "2. can the system's ar EXTRACT it?"
( cd "$WORK" && ar x hello.deb ) || { echo "   ar x failed"; fail=1; }
test -s "$WORK/data.tar" || { echo "   data.tar is empty or absent"; fail=1; }
echo "   debian-binary says: $(cat "$WORK/debian-binary")"

echo
echo "3. can the system's tar LIST the data member, WITH ITS MODES?"
if tar tvf "$WORK/data.tar"; then
  # THE MODE IS THE WHOLE POINT. The installer acts on it, so a reader that cannot see 0o755 on
  # usr/bin/hello has not verified the field this format exists to carry.
  if tar tvf "$WORK/data.tar" | grep -q '^-rwxr-xr-x.*usr/bin/hello'; then
    echo "   tar sees usr/bin/hello as rwxr-xr-x"
  else
    echo "   tar did NOT see the execute bits on usr/bin/hello"; fail=1
  fi
else
  echo "   tar refused data.tar"; fail=1
fi

echo
echo "4. do the extracted BYTES survive?"
( cd "$WORK" && tar xf data.tar )
if [ "$(cat "$WORK/usr/bin/hello")" = "$(printf '#!/bin/sh\necho hello\n')" ]; then
  echo "   usr/bin/hello is byte-identical"
else
  echo "   usr/bin/hello came back different"; fail=1
fi

echo
echo "5. and the control member?"
mkdir -p "$WORK/ctl"
cp "$WORK/control.tar" "$WORK/ctl/"
( cd "$WORK/ctl" && tar xf control.tar )
cat "$WORK/ctl/control"
grep -q '^Package: hello$' "$WORK/ctl/control" || { echo "   no Package field"; fail=1; }
# A CONTINUATION LINE IS A SINGLE LEADING SPACE in RFC822, and `dpkg` relies on it.
grep -q '^ with a continuation line$' "$WORK/ctl/control" \
  || { echo "   the continuation line is not RFC822-shaped"; fail=1; }

echo
echo "6. dpkg-deb, if this machine has one"
if command -v dpkg-deb >/dev/null 2>&1; then
  dpkg-deb -I "$WORK/hello.deb" || { echo "   dpkg-deb refused it"; fail=1; }
  dpkg-deb -c "$WORK/hello.deb" || { echo "   dpkg-deb could not list contents"; fail=1; }
else
  echo "   NOT PRESENT on this machine, so this is UNVERIFIED by dpkg itself."
  echo "   Reported rather than skipped: ar, tar and dpkg-deb are three readers and only two ran."
fi

echo
if [ "$fail" -eq 0 ]; then
  echo "AGREED: every reader present on this machine read it as a .deb."
  exit 0
fi
echo "DISAGREED: a reader that was not written here refused what src/libos/deb.mjs wrote."
exit 1
