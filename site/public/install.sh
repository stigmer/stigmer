#!/bin/sh
# =============================================================================
# Stigmer CLI installer
# =============================================================================
# Published at https://stigmer.ai/install.sh — this file lives in site/public/
# and is served verbatim by the website's deploy
# (.github/workflows/release.website.yaml), so it goes live on merge to main.
#
#   curl -fsSL https://stigmer.ai/install.sh | sh
#
# Design notes:
#   - The CLI ships as the @stigmer/cli npm package (pure JS, engines
#     node >=22.19.0 <23 || >=24, the server's range). There is no
#     standalone binary, so this installer provides the runtime: it always
#     vendors a pinned Node under $STIGMER_HOME/node rather than detecting a
#     system Node. One code path, byte-identical installs, and the CLI keeps
#     working if the user later upgrades or removes their own Node. Homebrew works the same way: the
#     formula declares `depends_on "node"` and never uses the user's Node.
#   - Nothing global is touched: everything lands under $STIGMER_HOME plus a
#     single launcher in $STIGMER_BIN_DIR. No sudo required.
#   - A new terminal finds `stigmer` by name. When $STIGMER_BIN_DIR is not on
#     PATH, one marked block is added to the start-up file the person's shell
#     ($SHELL) reads when a terminal opens, and the installer says which file.
#     macOS never puts ~/.local/bin on PATH, so without it the quickstart's
#     next step answers "command not found" (stigmer#3622). The block is
#     guarded, so a file read twice adds the folder once, and a file that
#     already carries the marker is left alone, so a re-run never writes it
#     twice. rustup, Bun and Deno's installers do the same.
#   - Re-running the script upgrades in place; it is also the upgrade path.
#   - .tar.gz is used on every platform (nodejs.org publishes it for both
#     darwin and linux) so only `tar` + `gzip` are needed — never `xz`,
#     which minimal containers often lack.
#   - Everything runs from main() at the bottom, so a truncated
#     `curl | sh` download executes nothing.
#
# Environment overrides:
#   STIGMER_VERSION   @stigmer/cli version to install    (default: latest)
#   STIGMER_HOME      install root                       (default: ~/.stigmer)
#   STIGMER_BIN_DIR   where the launcher goes            (default: ~/.local/bin)
#   STIGMER_NO_MODIFY_PATH=1  leave shell start-up files alone; only print
#                     the line to add
# =============================================================================

set -eu

# Pinned Node runtime. Bump to the current LTS as needed; must satisfy the
# `engines` range declared in @stigmer/cli's package.json.
NODE_VERSION="22.20.0"

STIGMER_HOME="${STIGMER_HOME:-$HOME/.stigmer}"
STIGMER_BIN_DIR="${STIGMER_BIN_DIR:-$HOME/.local/bin}"
STIGMER_VERSION="${STIGMER_VERSION:-latest}"
STIGMER_NO_MODIFY_PATH="${STIGMER_NO_MODIFY_PATH:-}"

# The first line of the block written into a shell start-up file. A file that
# carries it is never written again, and the uninstall advice names it.
PATH_MARKER="# Added by the Stigmer installer"

# Start-up files, newline-separated, set by add_to_path: every one that carries
# the block (named in the uninstall advice), the ones written by this run, and
# the ones it could not write.
PATH_FILES=""
ADDED_FILES=""
FAILED_FILES=""
NL='
'

# Colors only when stdout is a terminal (the script is often piped or logged).
if [ -t 1 ]; then
  BOLD="$(printf '\033[1m')"
  GREEN="$(printf '\033[0;32m')"
  YELLOW="$(printf '\033[1;33m')"
  RED="$(printf '\033[0;31m')"
  RESET="$(printf '\033[0m')"
else
  BOLD="" GREEN="" YELLOW="" RED="" RESET=""
fi

info() { printf '%s%s%s\n' "$GREEN" "$1" "$RESET"; }
warn() { printf '%s%s%s\n' "$YELLOW" "$1" "$RESET"; }
error() {
  printf '%serror:%s %s\n' "$RED" "$RESET" "$1" >&2
  exit 1
}

need_cmd() {
  command -v "$1" >/dev/null 2>&1 || error "required command not found: $1"
}

# Sets OS to darwin|linux and ARCH to x64|arm64 (nodejs.org tarball naming).
detect_platform() {
  OS="$(uname -s)"
  case "$OS" in
    Darwin) OS="darwin" ;;
    Linux) OS="linux" ;;
    *) error "unsupported operating system: $OS (Stigmer supports macOS and Linux)" ;;
  esac

  ARCH="$(uname -m)"
  case "$ARCH" in
    x86_64 | amd64) ARCH="x64" ;;
    aarch64 | arm64) ARCH="arm64" ;;
    *) error "unsupported architecture: $ARCH" ;;
  esac
}

# Reads "checksum  filename" lines on stdin and verifies the named files,
# using whichever sha-256 tool the platform provides (linux: sha256sum,
# macOS: shasum).
sha256_check() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum -c - >/dev/null
  else
    shasum -a 256 -c - >/dev/null
  fi
}

# Downloads the pinned Node runtime into $STIGMER_HOME/node, verifying the
# tarball against nodejs.org's signed checksum manifest. Skipped when the
# pinned version is already present (fast path for upgrades of the CLI only).
install_node() {
  node_dir="$STIGMER_HOME/node"

  if [ -x "$node_dir/bin/node" ] &&
    [ "$("$node_dir/bin/node" --version 2>/dev/null || true)" = "v$NODE_VERSION" ]; then
    info "Node v$NODE_VERSION already installed at $node_dir — skipping download."
    return 0
  fi

  tarball="node-v$NODE_VERSION-$OS-$ARCH.tar.gz"
  info "Downloading Node v$NODE_VERSION ($OS-$ARCH)..."
  curl -fsSL -o "$TMP_DIR/$tarball" "https://nodejs.org/dist/v$NODE_VERSION/$tarball"
  curl -fsSL -o "$TMP_DIR/SHASUMS256.txt" "https://nodejs.org/dist/v$NODE_VERSION/SHASUMS256.txt"

  (
    cd "$TMP_DIR"
    grep " $tarball\$" SHASUMS256.txt | sha256_check
  ) || error "checksum verification failed for $tarball"

  rm -rf "$node_dir"
  mkdir -p "$node_dir"
  tar -xzf "$TMP_DIR/$tarball" -C "$node_dir" --strip-components=1
  info "Node v$NODE_VERSION installed to $node_dir."
}

# Installs @stigmer/cli into its own npm prefix using only the vendored Node.
# npm places the bin link at $STIGMER_HOME/cli/bin/stigmer and the package
# under $STIGMER_HOME/cli/lib/node_modules/.
install_cli() {
  info "Installing @stigmer/cli@$STIGMER_VERSION (downloading packages — this can take a minute or two)..."
  PATH="$STIGMER_HOME/node/bin:$PATH" "$STIGMER_HOME/node/bin/npm" install -g \
    --prefix "$STIGMER_HOME/cli" \
    --no-fund --no-audit --no-update-notifier --loglevel=error \
    "@stigmer/cli@$STIGMER_VERSION"
}

# Writes the `stigmer` launcher. It execs the npm-created bin link (never a
# hardcoded JS path — the package layout is npm's concern) with the vendored
# Node runtime prepended to PATH, because the bin link's shebang is
# `#!/usr/bin/env node`.
write_launcher() {
  mkdir -p "$STIGMER_BIN_DIR"
  cat >"$STIGMER_BIN_DIR/stigmer" <<EOF
#!/bin/sh
# Stigmer CLI launcher, written by the installer at https://stigmer.ai/install.sh.
# Pins the CLI to its private Node runtime regardless of the user's PATH.
PATH="$STIGMER_HOME/node/bin:\$PATH" exec "$STIGMER_HOME/cli/bin/stigmer" "\$@"
EOF
  chmod +x "$STIGMER_BIN_DIR/stigmer"
}

# Prints $1 as one shell word that expands to it, readable when it sits under
# $HOME ("$HOME/.local/bin"), single-quoted otherwise. sh, bash, zsh and fish
# all read both forms the same way.
shell_word() {
  case "$1" in
    "$HOME"/*)
      rest="${1#"$HOME"/}"
      case "$rest" in
        *[!A-Za-z0-9._/-]*) ;;
        *)
          # The literal $HOME is intended: the word is written into a start-up
          # file, where the shell expands it.
          # shellcheck disable=SC2016
          printf '"$HOME/%s"' "$rest"
          return 0
          ;;
      esac
      ;;
  esac
  printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"
}

# Prints the start-up files a new terminal of the person's shell reads, one a
# line: the files the block goes into.
#   zsh:  .zshrc, read by every interactive zsh (macOS Terminal's login shells
#         and Linux's non-login ones alike).
#   bash: .bashrc for Linux terminals (non-login shells), and the one login
#         file bash reads (macOS Terminal): the first of .bash_profile,
#         .bash_login and .profile that exists, else .profile. Creating a
#         .bash_profile beside an existing .profile would stop bash reading it.
#   fish: a file of its own in conf.d.
#   anything else, or $SHELL unset: .profile.
path_files() {
  case "${SHELL:-}" in
    */zsh) printf '%s\n' "${ZDOTDIR:-$HOME}/.zshrc" ;;
    */bash)
      printf '%s\n' "$HOME/.bashrc"
      for login_file in "$HOME/.bash_profile" "$HOME/.bash_login" "$HOME/.profile"; do
        if [ -f "$login_file" ]; then
          printf '%s\n' "$login_file"
          return 0
        fi
      done
      printf '%s\n' "$HOME/.profile"
      ;;
    */fish) printf '%s\n' "${XDG_CONFIG_HOME:-$HOME/.config}/fish/conf.d/stigmer.fish" ;;
    *) printf '%s\n' "$HOME/.profile" ;;
  esac
}

# Records in PATH_FILES each of path_files that carries the block, and writes it
# into those that lack it, unless $STIGMER_BIN_DIR is already on PATH or
# STIGMER_NO_MODIFY_PATH is set. A file that cannot be written goes to
# FAILED_FILES, and print_next_steps prints the line to add by hand.
add_to_path() {
  dir_word="$(shell_word "$STIGMER_BIN_DIR")"
  # One file a line, so a home folder with a space in it stays one word.
  saved_ifs="$IFS"
  IFS="$NL"
  for path_file in $(path_files); do
    IFS="$saved_ifs"
    if [ -f "$path_file" ] && grep -qF "$PATH_MARKER" "$path_file"; then
      PATH_FILES="$PATH_FILES$path_file$NL"
      continue
    fi
    case ":$PATH:" in
      *":$STIGMER_BIN_DIR:"*) continue ;;
    esac
    [ -z "$STIGMER_NO_MODIFY_PATH" ] || continue
    case "$path_file" in
      *.fish) path_line="contains -- $dir_word \$PATH; or set -gx PATH $dir_word \$PATH" ;;
      *) path_line="case \":\$PATH:\" in *:$dir_word:*) ;; *) export PATH=$dir_word:\"\$PATH\" ;; esac" ;;
    esac
    # The group's own stderr is silenced, so a file that cannot be opened is
    # skipped without the shell's raw error.
    if { mkdir -p "$(dirname "$path_file")" &&
      printf '\n%s\n%s\n' "$PATH_MARKER" "$path_line" >>"$path_file"; } 2>/dev/null; then
      PATH_FILES="$PATH_FILES$path_file$NL"
      ADDED_FILES="$ADDED_FILES$path_file$NL"
    else
      FAILED_FILES="$FAILED_FILES$path_file$NL"
    fi
  done
  IFS="$saved_ifs"
}

print_next_steps() {
  installed_version="$("$STIGMER_BIN_DIR/stigmer" version)" ||
    error "installation verification failed: could not run '$STIGMER_BIN_DIR/stigmer version'"

  printf '\n'
  info "Stigmer CLI v$installed_version installed to $STIGMER_BIN_DIR/stigmer"

  # The literal $PATH is intended: this line is printed for the user to run.
  # shellcheck disable=SC2016
  export_line="$(printf 'export PATH="%s:$PATH"' "$STIGMER_BIN_DIR")"
  case ":$PATH:" in
    *":$STIGMER_BIN_DIR:"*) ;;
    *)
      printf '\n'
      printf '%s' "$PATH_FILES" | while IFS= read -r path_file; do
        case "$NL$ADDED_FILES" in
          *"$NL$path_file$NL"*) info "Added $STIGMER_BIN_DIR to your PATH in $path_file" ;;
          *) info "Your PATH gets $STIGMER_BIN_DIR from $path_file" ;;
        esac
      done
      if [ -n "$FAILED_FILES" ]; then
        printf '%s' "$FAILED_FILES" | while IFS= read -r path_file; do
          warn "Could not write $path_file. Add this line to it yourself:"
        done
      elif [ -n "$PATH_FILES" ]; then
        printf 'A new terminal finds stigmer. To use it in this one, run:\n'
      else
        warn "$STIGMER_BIN_DIR is not in your PATH. Add it to your shell profile:"
      fi
      printf '\n  %s\n' "$export_line"
      ;;
  esac

  printf '\n%sGet started:%s\n' "$BOLD" "$RESET"
  printf '  Start the local stack:  stigmer up\n'
  printf '  The first start asks for your Anthropic key, without showing it, and saves it.\n'
  printf '  OpenAI, Gemini or a local model instead: https://stigmer.ai/docs/guides/integrations/model-provider-keys\n'
  printf '\n'
  printf 'Upgrade any time by re-running this installer.\n'
  printf 'Uninstall with:  rm -rf %s %s/stigmer\n' "$STIGMER_HOME" "$STIGMER_BIN_DIR"
  if [ -n "$PATH_FILES" ]; then
    printf '%s' "$PATH_FILES" | while IFS= read -r path_file; do
      printf '                 and remove the two lines under "%s" in %s\n' "$PATH_MARKER" "$path_file"
    done
  fi
}

main() {
  printf '%sStigmer CLI installer%s\n\n' "$BOLD" "$RESET"

  need_cmd curl
  need_cmd tar
  command -v sha256sum >/dev/null 2>&1 || command -v shasum >/dev/null 2>&1 ||
    error "required command not found: sha256sum or shasum"

  detect_platform

  TMP_DIR="$(mktemp -d)"
  trap 'rm -rf "$TMP_DIR"' EXIT INT TERM

  install_node
  install_cli
  write_launcher
  add_to_path
  print_next_steps
}

main "$@"
