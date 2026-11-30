#!/usr/bin/env bash
set -Eeuo pipefail

REPO="gymnasticst/my-app"
REF="${FERRO_REF:-main}"
TMP_DIR=""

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
if (major < 22 || (major === 22 && minor < 5)) {
  console.error("Ferro requires Node.js 22.5 or newer (Node 24 recommended).");
  process.exit(1);
}
' || exit 1

if [[ ! "$REF" =~ ^[A-Za-z0-9._/-]+$ || "$REF" == *".."* ]]; then
  fail "FERRO_REF must be a branch, tag or commit ref without path traversal."
fi

command -v git >/dev/null 2>&1 || printf 'Note: git is not installed; the installer downloads a source archive instead.\n' >&2

TMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/ferro-install.XXXXXX")"
ARCHIVE="$TMP_DIR/source.tar.gz"
SOURCE_DIR="$TMP_DIR/source"
mkdir -p "$SOURCE_DIR"

URL="https://codeload.github.com/$REPO/tar.gz/refs/heads/$REF"
if [[ "$REF" != "main" ]]; then
  URL="https://codeload.github.com/$REPO/tar.gz/$REF"
fi

printf 'Downloading Ferro (%s)...\n' "$REF"
curl --fail --silent --show-error --location --retry 3 --proto '=https' --tlsv1.2 "$URL" -o "$ARCHIVE"   || fail "could not download source archive. Check the repository URL and your network connection."

tar -xzf "$ARCHIVE" --strip-components=1 -C "$SOURCE_DIR"   || fail "the downloaded source archive could not be unpacked."

[[ -f "$SOURCE_DIR/package.json" ]] || fail "source archive does not contain package.json."
[[ -f "$SOURCE_DIR/package-lock.json" ]] || fail "source archive does not contain package-lock.json."

printf 'Installing build dependencies...\n'
npm --prefix "$SOURCE_DIR" ci --no-audit --no-fund   || fail "dependency installation failed."

printf 'Building Ferro...\n'
npm --prefix "$SOURCE_DIR" run build   || fail "Ferro build failed."

printf 'Creating installable package...\n'
PACK_FILE="$(npm pack --silent --prefix "$SOURCE_DIR" --pack-destination "$TMP_DIR" | tail -n 1)"
[[ -f "$TMP_DIR/$PACK_FILE" ]] || fail "npm pack did not produce an installable package."

printf 'Installing ferro globally...\n'
npm install --global "$TMP_DIR/$PACK_FILE" --no-audit --no-fund   || fail "global installation failed. Check npm global permissions; do not run this installer with sudo."

if ! command -v ferro >/dev/null 2>&1; then
  printf '\nFerro was installed, but its npm global bin directory is not in PATH.\n' >&2
  printf 'Run: npm config get prefix\n' >&2
else
  printf '\nFerro %s installed successfully.\n' "$(ferro --version 2>/dev/null || printf 'version unavailable')"
  printf 'Start with: ferro\n'
  printf 'Check the installation with: ferro doctor\n'
fi
