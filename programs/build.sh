#!/usr/bin/env bash
# Builds the Brinkcoin program. Usage: programs/build.sh <output folder>
# Produces brinkcoin.mjs (bundle), then for Windows and Linux: brinkcoin (everything)
# and brinkcoin-wallet (the same program opened straight on the synchronised wallet).
set -euo pipefail
cd "$(dirname "$0")/.."
out="${1:-/tmp/brk}"
mkdir -p "$out"
cp programs/start/*.bat programs/start/*.sh programs/README.txt programs/STRATUM.md "$out/"
bun build programs/brinkcoin.ts --target=node --outfile "$out/brinkcoin.mjs"
if [ "${2:-}" = "all" ]; then
  deno compile -A --unstable-webgpu --no-check --target x86_64-pc-windows-msvc -o "$out/brinkcoin.exe" "$out/brinkcoin.mjs"
  deno compile -A --unstable-webgpu --no-check --target x86_64-unknown-linux-gnu -o "$out/brinkcoin" "$out/brinkcoin.mjs"
  deno compile -A --unstable-webgpu --no-check --target x86_64-pc-windows-msvc -o "$out/brinkcoin-wallet.exe" "$out/brinkcoin.mjs" wallet-app
  deno compile -A --unstable-webgpu --no-check --target x86_64-unknown-linux-gnu -o "$out/brinkcoin-wallet" "$out/brinkcoin.mjs" wallet-app
fi
