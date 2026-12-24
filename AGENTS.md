# Agent & Automated Verification Guide (`AGENTS.md`)

`WICKLESS` is built for zero-secret, one-command verification on **Stellar Protocol 30 (Testnet)**.

## Prerequisites (Cloud / Linux / GitHub Codespaces)
- Rust stable (`>= 1.92.0`) with target `wasm32v1-none`
- `stellar-cli` `>= 30.1.0`
- Node.js `>= 20`
- **No `.env` secrets required** for verification (`npm run verify:all` uses public Stellar Testnet RPC `https://soroban-testnet.stellar.org`).

## One-Command Full Verification
```bash
npm run verify:all
```

What `npm run verify:all` executes:
1. **`npm run test:contract` (`cargo test`):**
   - Verifies 0-stroop conservation across unified Earn Pool LP deposits, `W...` muxed deposits (`CAP-0084`), `BTC3L`/`XLM3L`/`BTC2S` buys/sells/syncs, and prediction markets.
   - Verifies exact coin-margined `3.0x` USD return on `XLM3L` (`+10%` XLM -> `+30%` USD).
   - Verifies negative security refusals: `ExposureCapExceeded` (`>80%`), `OracleDivergence` (`>1.5%`), `OracleStale` (`>300s`), `VaultLocked` (unsigned Post-Quantum withdrawal), and `ChallengeWindowActive`.
   - Verifies 4-outcome `PriceRange` oracle settlement AND permissionless bonded `EventOptimistic` proposal -> challenge window -> bond return -> claim.
2. **`npm run verify:testnet` (`node scripts/verify-testnet.mjs`):**
   - Confirms live Stellar Testnet RPC is running `protocolVersion >= 30`.
   - Confirms the pinned Contract ID in `deployments/testnet.json` and verifies every canonical Testnet transaction hash returns `SUCCESS` on-chain.

## Build Contract WASM
```bash
npm run build:contract
```

## Run Frontend Locally
```bash
npm --prefix apps/web install
npm run dev:web
```
