#!/usr/bin/env bash
# Builds the Brinkcoin program. Usage: programs/build.sh <output folder>
# Produces brinkcoin.mjs (bundle), then for Windows and Linux: brinkcoin (everything)
# and brinkcoin-wallet (the same program opened straight on the synchronised wallet),
# plus stratum-server/ with brinkcoin-stratum and its installation files.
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
  # The public Stratum server is its own program: it holds no wallet code.
  mkdir -p "$out/stratum-server"
  cp programs/stratum-deploy/* programs/STRATUM.md "$out/stratum-server/"
  bun build programs/stratum-server.ts --target=node --outfile "$out/stratum-server/brinkcoin-stratum.mjs"
  deno compile -A --no-check --target x86_64-pc-windows-msvc -o "$out/stratum-server/brinkcoin-stratum.exe" "$out/stratum-server/brinkcoin-stratum.mjs"
  deno compile -A --no-check --target x86_64-unknown-linux-gnu -o "$out/stratum-server/brinkcoin-stratum" "$out/stratum-server/brinkcoin-stratum.mjs"
  rm "$out/stratum-server/brinkcoin-stratum.mjs"
fi
