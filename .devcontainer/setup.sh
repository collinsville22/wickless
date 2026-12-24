#!/usr/bin/env bash
set -euo pipefail

echo "=== [1/3] Updating Rust stable & adding wasm32v1-none target ==="
rustup update stable
rustup default stable
rustup target add wasm32v1-none
rustc --version

echo "=== [2/3] Installing libdbus-1-3 and prebuilt stellar-cli v30.1.0 ==="
if ! ldconfig -p | grep -q libdbus-1.so.3; then
  sudo apt-get update -qq && sudo apt-get install -y -qq libdbus-1-3
fi
if ! command -v stellar >/dev/null 2>&1 || ! stellar --version | grep -q "30\."; then
  curl -fsSL https://github.com/stellar/stellar-cli/releases/download/v30.1.0/stellar-cli-30.1.0-x86_64-unknown-linux-gnu.tar.gz \
    | sudo tar -xz -C /usr/local/bin stellar
fi
stellar --version

echo "=== [3/3] Checking Node.js & npm ==="
node --version
npm --version
echo "=== WICKLESS Codespace toolchain ready ==="
