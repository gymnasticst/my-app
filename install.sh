#!/usr/bin/env bash
set -Eeuo pipefail

REPO="gymnasticst/my-app"
REF="${FERRO_REF:-main}"
TMP_DIR=""
INSTALL_ROOT="${FERRO_INSTALL_ROOT:-${HOME}/.local/opt/ferro}"
BIN_DIR="${FERRO_BIN_DIR:-${HOME}/.local/bin}"

cleanup() {
  if [[ -n "${TMP_DIR}" && -d "${TMP_DIR}" ]]; then
    rm -rf -- "${TMP_DIR}"
  fi
}
trap cleanup EXIT

fail() {
  printf 'ferro installer: %s\n' "$*" >&2
  exit 1
}

case "$(uname -s)" in
  Linux|Darwin) ;;
  *) fail "supported systems are Linux and macOS. Windows users can use WSL." ;;
esac

for tool in curl tar node npm; do
  command -v "$tool" >/dev/null 2>&1 || fail "missing required command: $tool"
done

node -e '
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 26 || (major === 26 && minor < 4)) {
  console.error("Ferro TUI requires Node.js 26.4 or newer (OpenTUI native FFI).");
  process.exit(1);
}
' || exit 1

if [[ ! "$REF" =~ ^[A-Za-z0-9._/-]+$ || "$REF" == *".."* ]]; then
  fail "FERRO_REF must be a branch, tag or commit ref without path traversal."
fi

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/ferro-install.XXXXXX")"
ARCHIVE="$TMP_DIR/source.tar.gz"
SOURCE_DIR="$TMP_DIR/source"
mkdir -p "$SOURCE_DIR"

if [[ "$REF" == "main" ]]; then
  URL="https://codeload.github.com/$REPO/tar.gz/refs/heads/main"
else
  URL="https://codeload.github.com/$REPO/tar.gz/$REF"
fi

printf 'Downloading Ferro source (%s)...\n' "$REF"
curl --fail --silent --show-error --location --retry 3 --proto '=https' --tlsv1.2 "$URL" -o "$ARCHIVE" \
  || fail "could not download source archive. Check the repository URL and your network connection."

tar -xzf "$ARCHIVE" --strip-components=1 -C "$SOURCE_DIR" \
  || fail "the downloaded source archive could not be unpacked."

[[ -f "$SOURCE_DIR/package.json" ]] || fail "source archive does not contain package.json."
[[ -f "$SOURCE_DIR/package-lock.json" ]] || fail "source archive does not contain package-lock.json."

printf 'Installing build dependencies...\n'
npm --prefix "$SOURCE_DIR" install --no-audit --no-fund \
  || fail "dependency installation failed."

printf 'Building Ferro...\n'
npm --prefix "$SOURCE_DIR" run build \
  || fail "Ferro build failed."

printf 'Creating installable package...\n'
PACK_FILE="$(cd "$SOURCE_DIR" && npm pack --silent --pack-destination "$TMP_DIR")"
[[ -f "$TMP_DIR/$PACK_FILE" ]] || fail "npm pack did not produce an installable package."

printf 'Installing Ferro in %s...\n' "$INSTALL_ROOT"
mkdir -p "$INSTALL_ROOT" "$BIN_DIR"
npm install --prefix "$INSTALL_ROOT" "$TMP_DIR/$PACK_FILE" --no-audit --no-fund \
  || fail "package installation failed."

printf '%s\n' "$INSTALL_ROOT" > "$INSTALL_ROOT/.ferro-install-root"
printf -v QUOTED_INSTALL_ROOT '%q' "$INSTALL_ROOT"
printf -v QUOTED_BIN_DIR '%q' "$BIN_DIR"
cat > "$BIN_DIR/ferro" <<WRAPPER
#!/usr/bin/env bash
export FERRO_INSTALL_ROOT=$QUOTED_INSTALL_ROOT
export FERRO_BIN_DIR=$QUOTED_BIN_DIR
exec node "\$FERRO_INSTALL_ROOT/node_modules/ferro-code/bin/ferro.js" "\$@"
WRAPPER
chmod 0755 "$BIN_DIR/ferro"

"$BIN_DIR/ferro" --version >/dev/null \
  || fail "the installed Ferro executable did not start."

printf '\nFerro installed successfully.\n'
printf 'Executable: %s/ferro\n' "$BIN_DIR"
printf 'Start with: ferro\n'
printf 'Check the installation with: ferro doctor\n'

case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *)
    printf '\nAdd this directory to PATH to run ferro from any shell:\n'
    printf '  export PATH="%s:$PATH"\n' "$BIN_DIR"
    ;;
esac
