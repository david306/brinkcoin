# Brinkcoin (BRK)

Public source for the Brinkcoin mining and wallet programs, the local node and pool commands, and their shared chain rules. Website: https://mybrinkcoin.com. Downloads: https://mybrinkcoin.com/download. White paper: https://mybrinkcoin.com/whitepaper.

## What is included

- BrinkHash proof of work and its graphics-card shader, with CPU verification.
- Block and transfer validation, signatures, difficulty, the annual halving and emission rules.
- Nvidia and AMD graphics-card mining; solo and online-pool modes.
- A wallet window, continuous local chain synchronization, backups and a local RPC connection.
- Brink AI client and GPU-lending commands, using a locally run Ollama model.
- Pure rule tests and a transparent 200×200 PNG coin icon.

This is the **program and core-rule source**, not an export of the private Brinkcoin website. The website's Lovable Cloud deployment, hosted online node/pool/AI service implementation, administrator sign-in, visitor reports and private configuration are not included. No wallet keys, visitor records or live database data are included. The hosted service implementation is not made public by this repository. Exchanges may request those additional sources or integration work before approving a listing.

## Build

Install Bun and Deno, then run:

```sh
bun install
bun run build
```

This bundles the program into `build/brinkcoin.mjs`. To compile the Windows and Linux programs with WebGPU support:

```sh
bun run build:all
```

The build folder also contains the wallet launcher, the full program guide, and the mining start scripts. Read `programs/README.txt` for commands. Graphics-card mining requires a compatible driver and WebGPU adapter. Windows and real-card performance have not been validated by these source tests.

## Test

```sh
bun run test
```

The tests check chain rules, rewards, transfer fees, pool share weights and the matching BrinkHash implementation. Some proof-of-work tests take about a minute.

## Network facts

BRK is a coin with its own proof-of-work blockchain, not an ERC-20 or BEP-20 token. The target interval is 60 seconds; actual block times vary. Rewards begin at 998 BRK and halve every 525,600 blocks. Regular transfers cost 10 BRK from the activation height defined in the chain rules; transfers to and from the designated Brink AI wallet are exempt. The online pool's total fee is 2%.

## Security and listing status

Brinkcoin is experimental. Keep wallet keys and backups out of GitHub. The default data folder and environment files are ignored. There is no guaranteed mining income, exchange listing, market price or audited security claim. Do not report a requested listing price as an established market price.

No open-source licence has been selected. Public availability of the source is not a claim that the project has a specific open-source licence.
