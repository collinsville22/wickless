# Agent & Automated Verification Guide (`AGENTS.md`)

`WICKLESS` is built for zero-secret, one-command verification on **Stellar Protocol 30 (Testnet)**.

## Prerequisites (Cloud / Linux / GitHub Codespaces)
- Rust stable (`>= 1.92.0`) with target `wasm32v1-none`
- `stellar-cli` `>= 30.1.0`
- Node.js `>= 20`
- **No `.env` secrets required** for verification (`npm run verify:all` uses public Stellar Testnet RPC `https://soroban-testnet.stellar.org` and Horizon `https://horizon-testnet.stellar.org`).

## One-Command Full Verification
```bash
npm --prefix apps/web install && npm run verify:all
```

What `npm run verify:all` executes:
1. **`npm run test:contract` (`cargo test`):**
   - Verifies 0-stroop conservation across unified Earn Pool LP deposits, `W...` muxed deposits (`CAP-0084`), leveraged token buys/sells/syncs, full zero-dust redemptions, admin pause/fee-sweep, and prediction markets.
   - Verifies exact coin-margined `3.0x` USD return on `XLM3L` (`+10%` XLM → `+30%` USD).
   - Verifies negative security refusals: `ExposureCapExceeded` (`>80%`), `OracleDivergence` (unit tests: `>1.5%`; live Testnet config: `>3.0%`), `OracleStale` (unit tests: `>300s`; live Testnet config: `>3600s`, RedStone `14,400s`), `VaultLocked` (unsigned PQ withdrawal & Ed25519 key-overwrite rejection), `ChallengeWindowActive`, `resolve_dispute_pq` dispute/outcome/referee-quorum guard refusals (`PredictionNotDisputed`, `InvalidOutcomeCount`, `DuplicateReferee`, `InvalidPostQuantumSig`), cross-market refund drain prevention, dispute-timeout bond recovery, flash-LP depth EMA protection, and LP-withdraw anomaly-pause immunity.
   - Verifies 4-outcome `PriceRange` oracle settlement AND permissionless bonded `EventOptimistic` proposal → challenge window → bond return → claim.
2. **`npm run verify:testnet` (`node scripts/verify-testnet.mjs`):**
   - Confirms live Stellar Testnet RPC is running `protocolVersion >= 30`.
   - When `@stellar/stellar-sdk` is installed (e.g. `apps/web` or CI, where missing SDK fails fast), verifies live on-chain `check_conservation() === true`, live pool state, live multi-oracle BTC quote, and `>100`-day instance TTL.
   - Verifies every canonical Testnet transaction hash in `deployments/testnet.json` returns `SUCCESS` on-chain (using Soroban RPC `getTransaction` with automatic Horizon archive fallback past RPC's 24h window).

## Build Contract WASM
```bash
npm run build:contract
```

## Run Frontend Locally
```bash
npm --prefix apps/web install
npm run dev:web
```
