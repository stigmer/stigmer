#!/bin/sh
# =============================================================================
# The installer leaves `stigmer` ready to type in a new terminal
# =============================================================================
# Usage: sh test/install/install-script-path.sh <installer> <zsh|bash>
#
# A reader runs the quickstart's install line and types `stigmer up` next. On
# a fresh Mac that answered "command not found" (stigmer#3622): the launcher
# went into ~/.local/bin, which macOS never puts on PATH. Calling the launcher
# by its full path, as the lane's other steps do, cannot see that, so this
# script meets the installer the way the reader does:
#
#   1. install into an empty home, with $SHELL naming the shell under test;
#   2. open a new terminal's shell (a login shell, and for bash also the
#      non-login one Linux terminals start) with nothing inherited but a
#      system PATH, and type `stigmer version` by name;
#   3. run the installer again and find exactly one marked block per file;
#   4. install with STIGMER_NO_MODIFY_PATH=1 into another empty home and find
#      no start-up file written.
#
# Every run shares one STIGMER_HOME, so Node downloads once. It never touches
# the caller's own home.
# =============================================================================

set -eu

INSTALLER="${1:?usage: install-script-path.sh <installer> <zsh|bash>}"
SHELL_NAME="${2:?usage: install-script-path.sh <installer> <zsh|bash>}"
SHELL_PATH="$(command -v "$SHELL_NAME")" || {
  echo "FAIL: $SHELL_NAME is not installed" >&2
  exit 1
}
INSTALLER="$(cd "$(dirname "$INSTALLER")" && pwd)/$(basename "$INSTALLER")"

# The PATH a new terminal starts from before any start-up file runs; the
# system's own start-up (macOS's path_helper, Ubuntu's /etc/profile) adds to it.
SYSTEM_PATH="/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
MARKER="# Added by the Stigmer installer"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT INT TERM
SHARED_STIGMER_HOME="$WORK/stigmer-home"

fail() {
  echo "FAIL: $1" >&2
  exit 1
}

# install <home> [extra env assignments...]: runs the installer as the reader
# does, `sh` on the script, in a clean environment.
install() {
  home="$1"
  shift
  env -i HOME="$home" PATH="$SYSTEM_PATH" SHELL="$SHELL_PATH" TERM=dumb \
    STIGMER_HOME="$SHARED_STIGMER_HOME" "$@" sh "$INSTALLER" >"$home.log" 2>&1 ||
    {
      cat "$home.log" >&2
      fail "the installer exited non-zero"
    }
}

# by_name <home> <flags>: a new terminal's shell, typing `stigmer` by name.
by_name() {
  env -i HOME="$1" PATH="$SYSTEM_PATH" SHELL="$SHELL_PATH" TERM=dumb \
    "$SHELL_PATH" "$2" -c 'stigmer version' </dev/null
}

startup_files() {
  find "$1" -maxdepth 4 \( -name .zshrc -o -name .bashrc -o -name .profile \
    -o -name .bash_profile -o -name .bash_login -o -name '*.fish' \) \
    -not -path '*/.stigmer/*' -not -path '*/.npm/*' -type f
}

echo "== $SHELL_NAME: install into an empty home"
HOME_A="$WORK/home-a"
mkdir -p "$HOME_A"
install "$HOME_A"

echo "== $SHELL_NAME: a new login shell finds stigmer by name"
by_name "$HOME_A" -lic >/dev/null || fail "a new $SHELL_NAME login shell answered: $(by_name "$HOME_A" -lic 2>&1 || true)"
if [ "$SHELL_NAME" = bash ]; then
  echo "== bash: a new non-login interactive shell (a Linux terminal) finds stigmer by name"
  by_name "$HOME_A" -ic >/dev/null || fail "a new bash non-login shell answered: $(by_name "$HOME_A" -ic 2>&1 || true)"
fi

echo "== $SHELL_NAME: the installer says which file it changed"
grep -F "Added $HOME_A/.local/bin to your PATH in" "$HOME_A.log" >/dev/null ||
  fail "the installer did not say which file it changed:
$(cat "$HOME_A.log")"

echo "== $SHELL_NAME: a second run leaves one block per file"
install "$HOME_A"
files="$(startup_files "$HOME_A")"
[ -n "$files" ] || fail "no start-up file carries the block"
echo "$files" | while IFS= read -r f; do
  count="$(grep -cF "$MARKER" "$f" || true)"
  [ "$count" = 1 ] || fail "$f carries the block $count times"
  echo "   $f: one block"
done

echo "== $SHELL_NAME: STIGMER_NO_MODIFY_PATH=1 writes no start-up file"
HOME_B="$WORK/home-b"
mkdir -p "$HOME_B"
install "$HOME_B" STIGMER_NO_MODIFY_PATH=1
written="$(startup_files "$HOME_B")"
[ -z "$written" ] || fail "STIGMER_NO_MODIFY_PATH=1 still wrote: $written"
grep -F "is not in your PATH" "$HOME_B.log" >/dev/null ||
  fail "STIGMER_NO_MODIFY_PATH=1 did not print the line to add"

echo "PASS: $SHELL_NAME finds stigmer by name after the install"
