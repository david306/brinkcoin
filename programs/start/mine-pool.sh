#!/usr/bin/env bash
# Brinkcoin - mine in the pool with your own address.
# 1. Replace PUT-YOUR-BRK-ADDRESS-HERE with your address (it starts with BRK;
#    the wallet shows it under Receive).
# 2. Save, then run:  ./mine-pool.sh
ADDRESS="PUT-YOUR-BRK-ADDRESS-HERE"

cd "$(dirname "$0")" || exit 1
if [ "$ADDRESS" = "PUT-YOUR-BRK-ADDRESS-HERE" ]; then
  echo "Your address is not set yet."
  echo "Open this file in a text editor and put your BRK address in place of PUT-YOUR-BRK-ADDRESS-HERE."
  exit 1
fi
exec ./brinkcoin mine --wallet "$ADDRESS" --pool
