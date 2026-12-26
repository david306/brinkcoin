# BrinkHash Stratum extension (version 13)

This is a BrinkHash adaptation of Stratum V1's line-delimited JSON session methods.
It is **not** compatible with Bitcoin's coinbase, extranonce, Merkle-branch or
80-byte-header encoding. A miner needs BrinkHash v2 support and this job format.
No algorithm, chain, reward or payout rule changes. No getblocktemplate dependency.

## Session

- `mining.subscribe ["client name"]`: result `[[["mining.notify","brinkhash-v2"]],"",0]`.
- `mining.authorize ["BRKaddress.worker","x"]`: address validation, not wallet-key authentication.
  Anyone may mine for a public payout address; this grants no wallet access.
- `mining.set_difficulty [2 ** (shareBits - 32)]`: informational difficulty relative to 32 bits.
  Use the explicit shareBits in the job for hashing.
- `mining.notify [job, true]`: discard old work. The job object has `id`, `prefix`,
  `nonceBase`, `nonceStart`, `shareBits`, `blockBits`, `shareWeight`.
  Hash `prefix + decimal(nonceDigits)` using BrinkHash. Submit `nonceBase + nonceDigits`.
  Use ten decimal digits from 1000000000 through 9999999999; never reuse a nonce.
- `mining.submit ["BRKaddress", "job-id", fullNonce]`: result is the canonical pool's
  acceptance object, including `block` and `weight` where supplied. Up to eight pending requests.
  Errors use `[code, message, null]`: 20 malformed/busy, 21 stale, 23 rejected, 24 unauthorized.

Jobs come from the existing pool's verified candidate headers. The online pool
recomputes all submitted hashes, rejects duplicates, verifies full blocks and settles
its existing accounts. The gateway holds neither wallet secrets nor payout books.
If the upstream disappears, clients are disconnected and reconnect for fresh work.
The Brinkcoin client retries through its normal work-fetching loop.

## Running safely

Default bind is loopback, port 3333. `--bind LAN-IP` permits your other computers.
`--tls-key FILE --tls-cert FILE` enables TLS; clients use `stratum+ssl://hostname:port`
and verify the certificate normally. Never disable certificate checks for public access.
Never publish private-key files or wallet backups. Frames are capped at 16 KiB,
connections at 64, idle sockets at 120 seconds, outgoing buffers at 64 KiB.
These bounds are not protection against a distributed attack. Use your firewall
and upstream network protections before opening to strangers.

On Linux, run as an unprivileged user under systemd with `Restart=on-failure`;
on Windows, configure a supervised startup task for your chosen executable and
restart policy. Back up the wallet's data folder separately and keep TLS keys private.
The gateway has no persistent accounting to back up: the existing online pool owns it.
A public server uses the separate `brinkcoin-stratum` program from the server kit on the
Download page. It contains no wallet code, refuses to start next to a wallet, refuses
plain TCP beyond its own computer, limits connections per internet address and loads
renewed certificates by itself. Its STRATUM-DEPLOY.md is the step-by-step procedure.
Publishing the website does not start a Stratum server.
