#!/usr/bin/env bash
set -Eeuo pipefail

REPO="gymnasticst/my-app"
REF="${CODEAGENT_REF:-main}"
TMP_DIR=""
INSTALL_ROOT="${CODEAGENT_INSTALL_ROOT:-${HOME}/.local/opt/ca}"
BIN_DIR="${CODEAGENT_BIN_DIR:-${HOME}/.local/bin}"
STEP=0

if [[ -t 1 && -z "${NO_COLOR:-}" ]]; then
  C_RESET=$'\033[0m'
  C_BOLD=$'\033[1m'
  C_CYAN=$'\033[38;5;81m'
  C_GREEN=$'\033[38;5;114m'
  C_YELLOW=$'\033[38;5;221m'
  C_RED=$'\033[38;5;203m'
  C_MUTED=$'\033[38;5;244m'
else
  C_RESET="" C_BOLD="" C_CYAN="" C_GREEN="" C_YELLOW="" C_RED="" C_MUTED=""
fi

cleanup() {
  if [[ -n "$TMP_DIR" && -d "$TMP_DIR" ]]; then rm -rf -- "$TMP_DIR"; fi
}
trap cleanup EXIT

step() {
  STEP=$((STEP + 1))
  printf '\n%b[%02d]%b %s\n' "$C_CYAN" "$STEP" "$C_RESET" "$1"
}
ok() { printf '  %b✓%b %s\n' "$C_GREEN" "$C_RESET" "$1"; }
note() { printf '  %b•%b %s\n' "$C_MUTED" "$C_RESET" "$1"; }
warn() { printf '  %b!%b %s\n' "$C_YELLOW" "$C_RESET" "$1" >&2; }
fail() {
  printf '\n  %b✗ CodeAgent installation failed%b\n  %s\n' "$C_RED" "$C_RESET" "$*" >&2
  exit 1
}

printf '  %bCodeAgent installer%b\n' "$C_BOLD" "$C_RESET"
printf '  %bAI coding agent for your terminal%b\n' "$C_MUTED" "$C_RESET"
printf '  %bSource: GitHub / %s%b\n\n' "$C_MUTED" "$REF" "$C_RESET"

case "$(uname -s)" in
  Linux|Darwin) ;;
  *) fail "Supported systems are Linux and macOS. Windows users can use WSL." ;;
esac
for tool in curl tar; do
  command -v "$tool" >/dev/null 2>&1 || fail "Missing required command: $tool"
done

version_ok() {
  local value="$1" major minor
  [[ "$value" =~ ^([0-9]+)\.([0-9]+)\.([0-9]+)([-+].*)?$ ]] || return 1
  major="${BASH_REMATCH[1]}"
  minor="${BASH_REMATCH[2]}"
  (( major > 26 || (major == 26 && minor >= 4) ))
}

find_compatible_node() {
  local candidate version
  local -a candidates=()
  while IFS= read -r candidate; do
    [[ -n "$candidate" ]] && candidates+=("$candidate")
  done < <(type -a -p node 2>/dev/null || true)
  candidates+=(/usr/local/bin/node /usr/bin/node /bin/node /opt/homebrew/bin/node /usr/local/opt/node@26/bin/node /opt/homebrew/opt/node@26/bin/node)
  for candidate in "${candidates[@]}"; do
    [[ -x "$candidate" ]] || continue
    version="$("$candidate" -p 'process.versions.node' 2>/dev/null || true)"
    if version_ok "$version"; then printf '%s' "$candidate"; return 0; fi
  done
  return 1
}

run_privileged() {
  if [[ "${EUID:-$(id -u)}" -eq 0 ]]; then "$@"
  elif command -v sudo >/dev/null 2>&1; then sudo "$@"
  else return 1
  fi
}

install_node_26() {
  if command -v apt-get >/dev/null 2>&1; then
    local setup_script
    setup_script="$(mktemp "${TMPDIR:-/tmp}/nodesource.XXXXXX")" || return 1
    if ! curl -fsSL https://deb.nodesource.com/setup_26.x -o "$setup_script"; then
      rm -f "$setup_script"; return 1
    fi
    if ! run_privileged bash "$setup_script"; then
      rm -f "$setup_script"; return 1
    fi
    rm -f "$setup_script"
    run_privileged apt-get install -y nodejs
    return $?
  fi
  if command -v brew >/dev/null 2>&1; then
    brew install node@26 || return 1
    brew link --overwrite node@26 || true
    return 0
  fi
  return 1
}

step "Checking system and Node.js runtime"
NODE_BIN="$(find_compatible_node || true)"
if [[ -z "$NODE_BIN" ]]; then
  CURRENT_NODE="$(node -p 'process.versions.node' 2>/dev/null || printf 'not installed')"
  warn "Found Node.js $CURRENT_NODE; CodeAgent requires Node.js 26.4.0 or newer."
  if [[ -r /dev/tty ]]; then
    printf '  Install Node.js 26 now? Uses NodeSource on Debian/Ubuntu or Homebrew on macOS. [y/N] ' > /dev/tty
    IFS= read -r NODE_ANSWER < /dev/tty || NODE_ANSWER="n"
    if [[ "$NODE_ANSWER" =~ ^[Yy]$ ]]; then
      install_node_26 || warn "Automatic Node.js installation did not complete."
      NODE_BIN="$(find_compatible_node || true)"
    fi
  fi
fi
if [[ -z "$NODE_BIN" ]]; then
  printf '\n  %bInstall a compatible Node.js version, then rerun this installer:%b\n' "$C_YELLOW" "$C_RESET" >&2
  if command -v apt-get >/dev/null 2>&1; then
    printf '    curl -fsSL https://deb.nodesource.com/setup_26.x | bash -\n'
    printf '    apt-get install -y nodejs\n'
  elif command -v brew >/dev/null 2>&1; then
    printf '    brew install node@26 && brew link --overwrite node@26\n'
  else
    printf '    https://nodejs.org/en/download\n'
  fi
  fail "Node.js 26.4.0 or newer is required. No compatible Node.js executable was found."
fi

NODE_VERSION="$("$NODE_BIN" -p 'process.versions.node')"
export PATH="$(dirname "$NODE_BIN"):$PATH"
command -v npm >/dev/null 2>&1 || fail "npm was not found alongside the selected Node.js runtime."
ok "Node.js $NODE_VERSION · $NODE_BIN"
ok "npm $(npm --version)"

if [[ ! "$REF" =~ ^[A-Za-z0-9._/-]+$ || "$REF" == *".."* ]]; then
  fail "CODEAGENT_REF must be a branch, tag or commit ref without path traversal."
fi

step "Downloading CodeAgent source"
TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/ca-install.XXXXXX")"
ARCHIVE="$TMP_DIR/source.tar.gz"
SOURCE_DIR="$TMP_DIR/source"
mkdir -p "$SOURCE_DIR"
if [[ "$REF" == "main" ]]; then URL="https://codeload.github.com/$REPO/tar.gz/refs/heads/main"
else URL="https://codeload.github.com/$REPO/tar.gz/$REF"
fi
curl --fail --silent --show-error --location --retry 3 --proto '=https' --tlsv1.2 "$URL" -o "$ARCHIVE" \
  || fail "Could not download source archive. Check the repository URL and network connection."
tar -xzf "$ARCHIVE" --strip-components=1 -C "$SOURCE_DIR" \
  || fail "The downloaded source archive could not be unpacked."
[[ -f "$SOURCE_DIR/package.json" ]] || fail "Source archive does not contain package.json."
[[ -f "$SOURCE_DIR/package-lock.json" ]] || fail "Source archive does not contain package-lock.json."
SOURCE_VERSION="$(CODEAGENT_PACKAGE_JSON="$SOURCE_DIR/package.json" "$NODE_BIN" -e 'console.log(require(process.env.CODEAGENT_PACKAGE_JSON).version)')"
[[ "$SOURCE_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+([+-].*)?$ ]] || fail "Source package.json contains an invalid version: $SOURCE_VERSION"
ok "Source archive downloaded and unpacked"

step "Installing build dependencies"
npm --prefix "$SOURCE_DIR" install --no-audit --no-fund || fail "Dependency installation failed."
ok "Dependencies installed"

step "Building CodeAgent"
npm --prefix "$SOURCE_DIR" run build || fail "CodeAgent build failed."
ok "Production build completed"

step "Preparing install directories"
mkdir -p "$INSTALL_ROOT" "$BIN_DIR"
ok "Install location: $INSTALL_ROOT"
ok "Command location: $BIN_DIR"

step "Installing CodeAgent"
(cd "$SOURCE_DIR" && npm pack --silent --pack-destination "$TMP_DIR" >/dev/null) \
  || fail "npm pack could not create an installable package."
shopt -s nullglob
PACK_FILES=("$TMP_DIR"/*.tgz)
shopt -u nullglob
[[ "${#PACK_FILES[@]}" -eq 1 && -f "${PACK_FILES[0]}" ]] \
  || fail "npm pack did not produce exactly one installable package."
npm install --prefix "$INSTALL_ROOT" "${PACK_FILES[0]}" --no-audit --no-fund || fail "Package installation failed."
printf '%s\n' "$INSTALL_ROOT" > "$INSTALL_ROOT/.ca-install-root"
printf -v QUOTED_INSTALL_ROOT '%q' "$INSTALL_ROOT"
printf -v QUOTED_BIN_DIR '%q' "$BIN_DIR"
printf -v QUOTED_NODE_BIN '%q' "$NODE_BIN"
cat > "$BIN_DIR/ca" <<WRAPPER
#!/usr/bin/env bash
export CODEAGENT_INSTALL_ROOT=$QUOTED_INSTALL_ROOT
export CODEAGENT_BIN_DIR=$QUOTED_BIN_DIR
exec $QUOTED_NODE_BIN "\$CODEAGENT_INSTALL_ROOT/node_modules/codeagent/bin/ca.js" "\$@"
WRAPPER
chmod 0755 "$BIN_DIR/ca"
ok "Executable created"

append_profile_block() {
  local profile="$1" line="$2"
  mkdir -p "$(dirname "$profile")"
  touch "$profile"
  if grep -Fq '# >>> CodeAgent PATH >>>' "$profile"; then return 0; fi
  {
    printf '\n# >>> CodeAgent PATH >>>\n'
    printf '%s\n' "$line"
    printf '# <<< CodeAgent PATH <<<\n'
  } >> "$profile"
}

step "Adding CodeAgent to PATH"
[[ -f "$SOURCE_DIR/scripts/path.sh" ]] || fail "Source archive is missing the PATH helper."
# Keep the CodeAgent launcher ahead of older global installations, even when
# BIN_DIR was already present later in PATH.
source "$SOURCE_DIR/scripts/path.sh"
prepend_path "$BIN_DIR"
printf -v PROFILE_BIN_DIR '%q' "$BIN_DIR"
PATH_LINE="case \"\$PATH\" in $PROFILE_BIN_DIR|$PROFILE_BIN_DIR:*) ;; *) PATH=$PROFILE_BIN_DIR:\"\$PATH\" ;; esac; export PATH"
SHELL_NAME="${SHELL##*/}"
case "$SHELL_NAME" in
  zsh)
    append_profile_block "$HOME/.zshrc" "$PATH_LINE"
    append_profile_block "$HOME/.zprofile" "$PATH_LINE"
    PROFILE_HINT='source ~/.zshrc'
    ;;
  fish)
    append_profile_block "$HOME/.config/fish/config.fish" "fish_add_path -m \"$BIN_DIR\""
    PROFILE_HINT='source ~/.config/fish/config.fish'
    ;;
  bash)
    append_profile_block "$HOME/.bashrc" "$PATH_LINE"
    if [[ -f "$HOME/.bash_profile" ]]; then
      append_profile_block "$HOME/.bash_profile" "$PATH_LINE"
    elif [[ -f "$HOME/.profile" ]]; then
      append_profile_block "$HOME/.profile" "$PATH_LINE"
    fi
    PROFILE_HINT='source ~/.bashrc'
    ;;
  *)
    append_profile_block "$HOME/.profile" "$PATH_LINE"
    PROFILE_HINT='source ~/.profile'
    ;;
esac
ok "PATH entry saved to your shell profile"
note "Activate it now with: $PROFILE_HINT"

step "Verifying installation"
INSTALLED_VERSION="$("$BIN_DIR/ca" --version | awk '{print $2}')"
[[ "$INSTALLED_VERSION" == "$SOURCE_VERSION" ]] || fail "Installed version $INSTALLED_VERSION does not match source package version $SOURCE_VERSION."
RESOLVED_CA="$(command -v ca || true)"
[[ "$RESOLVED_CA" == "$BIN_DIR/ca" ]] || fail "The shell resolves ca to $RESOLVED_CA instead of the newly installed $BIN_DIR/ca. Reload your shell PATH."
ok "CodeAgent $INSTALLED_VERSION starts successfully"
ok "The ca command resolves to $RESOLVED_CA"

printf '\n%b' "$C_GREEN"
cat <<'SUCCESS'
  +----------------------------------------------+
  |             CODEAGENT INSTALLED              |
  +----------------------------------------------+
SUCCESS
printf '%b\n' "$C_RESET"
printf '  Command : %bca%b\n' "$C_BOLD" "$C_RESET"
printf '  Version : %b%s%b\n' "$C_BOLD" "$INSTALLED_VERSION" "$C_RESET"
printf '  Binary  : %s/ca\n' "$BIN_DIR"
printf '  Start   : ca\n'
printf '  Doctor  : ca doctor\n\n'
