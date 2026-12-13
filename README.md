# solana-web3.js (Holosol x402 v2 SuperRPC Fork)

> [!TIP]
> Branch `feat/holosol-x402-rpc` adds native, strictly opt-in Holosol x402 v2 SuperRPC auto-payment support (`HOLOSOL_MAINNET_RPC`, `createHolosolX402Fetch`, `selectHolosolPaymentRequirement`, and `ConnectionConfig.x402`) with zero impact when `x402` is omitted.

## Holosol x402 v2 SuperRPC Quick Start

```ts
import {Connection, HOLOSOL_MAINNET_RPC} from '@solana/web3.js';

const connection = new Connection(HOLOSOL_MAINNET_RPC, {
  x402: {payHandler},
});
const slot = await connection.getSlot();
```

Or wrap `fetch` directly:

```ts
import {createHolosolX402Fetch, HOLOSOL_MAINNET_RPC} from '@solana/web3.js';

const x402Fetch = createHolosolX402Fetch({payHandler, appId: 'my-dapp'});
```

- Automatically handles HTTP `402` + `PAYMENT-REQUIRED` (x402 v2), preferring `0 SOL` gas facilitators (`PayAI`, `Kobaru`, `Ultravioleta`) via `extra.feePayer`.
- Retries with `PAYMENT-SIGNATURE` and caches `sessionToken` from `PAYMENT-RESPONSE` or `X-Holosol-Session` (`Authorization: Bearer <token>`) for zero-sign subsequent requests.
- Strictly opt-in: omitting `ConnectionConfig.x402` leaves stock `Connection` fetch behavior untouched.

### Zero-Fork / Zero-SDK Drop-In Options (Stock `@solana/web3.js`)

```bash
# 1. Zero-SDK plain URL (mint via POST https://holosol.xyz/x402/claim, then pass directly to stock Connection):
curl -sS -X POST https://holosol.xyz/x402/claim \
  -H 'Content-Type: application/json' \
  -d '{"chain":"solana","txSig":"<confirmed_tx_sig>"}'
# -> new Connection('https://holosol.xyz/s/<token>')

# 2. Local x402 RPC bridge (Node 20+, zero npm install; exposes http://127.0.0.1:8899):
curl -fsSL https://holosol.xyz/proxy.mjs | node --input-type=module

# 3. Hosted zero-dep fetch drop-in for Node 20+ / Bun:
curl -fsSL https://holosol.xyz/fetch.mjs -o holosol-fetch.mjs
```

### Live Verification: Holosol Pulse & HX402

- **Live Telemetry & Honest PMF**: [https://holosol.xyz/pulse](https://holosol.xyz/pulse) (`GET https://holosol.xyz/pulse/api/snapshot`)
- **HX402 Token-2022 Genesis Mint**: `CbVwNM5WuBhrGbZTc1Yfxy8Ec2r85trYznuZe4uJb24D` (`curl -sS https://holosol.xyz/api/x402/t22/CbVwNM5WuBhrGbZTc1Yfxy8Ec2r85trYznuZe4uJb24D`)

---

> [!IMPORTANT]
> Looking for Legacy `@solana/web3.js` (v.1.x)? That code exists on the [`maintenance/v1.x`](https://github.com/solana-foundation/solana-web3.js/tree/maintenance/v1.x) branch. Version 1.x is no longer actively maintained and receives critical fixes only. New development happens here, on the v3+.

This repository is a pnpm workspace containing `@solana/web3.js` and the tooling that ships alongside it. Each package is versioned and published independently; the root package is private and exists only to orchestrate installs and scripts across the workspace.

## Packages

| Package                                                         | Path                       | Description                                               |
| --------------------------------------------------------------- | -------------------------- | --------------------------------------------------------- |
| [`@solana/web3.js`](packages/web3.js/README.md)                 | `packages/web3.js`         | Solana JavaScript API                                     |
| [`@solana/wallet-adapter`](packages/wallet-adapter/README.md)   | `packages/wallet-adapter`  | Solana Wallet Adapter                                     |
| [`@solana/test-wallet`](packages/test-wallet/README.md)         | `packages/test-wallet`     | Mock Wallet Standard wallet for browser testing (private) |
| [`@solana/web3.js-helpers`](packages/web3.js-helpers/README.md) | `packages/web3.js-helpers` | Helper functions for @solana/web3.js (private)            |

## Development

### Prerequisites

- [Just](https://github.com/casey/just) (command runner) — `brew install just`
- Node.js 22.22.2+, 24.15.0+, or 26+ and pnpm 10

### Setup

```shell
just setup
```

### Common commands

```shell
just build      # bundle JavaScript and generate type definitions
just test       # unit tests across every package
just fmt        # check formatting
just lint       # check lint rules
just ci         # everything CI runs on a pull request
```

Run `just -l` to list every recipe, including the validator and release ones.
Running `just` with no arguments runs the default recipe: format, lint,
typecheck, build, and unit tests.

## Security

See [SECURITY.md](SECURITY.md) for how to report a vulnerability.
