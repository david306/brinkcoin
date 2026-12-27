#!/usr/bin/env bash
# Brinkcoin - mine in the pool with your own address.
# 1. Replace PUT-YOUR-BRK-ADDRESS-HERE with your address (it starts with BRK;
#    the wallet shows it under Receive).
# 2. Save, then run:  ./mine-pool.sh
ADDRESS="PUT-YOUR-BRK-ADDRESS-HERE"
# Optional: POWER is how much of its time the graphics card works (10 to 100).
# CARD is fast (most powerful card) or eco (integrated or economical card).
POWER=100
CARD=fast
# WORKER is a local rig label (not a separate pool account).
WORKER=rig-1
POOL="https://mybrinkcoin.com/api/public/pool"

cd "$(dirname "$0")" || exit 1
if [ "$ADDRESS" = "PUT-YOUR-BRK-ADDRESS-HERE" ]; then
  echo "Your address is not set yet."
  echo "Open this file in a text editor and put your BRK address in place of PUT-YOUR-BRK-ADDRESS-HERE."
  exit 1
fi
exec ./brinkcoin --algorithm brinkhash --pool "$POOL" --wallet "$ADDRESS" --worker "$WORKER" --power "$POWER" --card "$CARD"
