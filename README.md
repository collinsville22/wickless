# WICKLESS

**Zero-liquidation leveraged tokens and permissionless prediction markets on Stellar. One pool.**
*Guarded by live multi-oracle feeds. Protected by Protocol 30 Post-Quantum vaults.*

- **Live App (Zero Backend):** [`https://collinsville22.github.io/wickless/`](https://collinsville22.github.io/wickless/)
- **Live Testnet Contract (Protocol 30):** [`CDEBOLSRCL4HO3XHKBTYOW7X3HF6CFGU46VHGMYXM76SIQNBY6BJNDSM`](https://stellar.expert/explorer/testnet/contract/CDEBOLSRCL4HO3XHKBTYOW7X3HF6CFGU46VHGMYXM76SIQNBY6BJNDSM) (`52.0 KiB` optimized WASM · `wasmHash: 7c0f9541…aa2c4e`)
- **Live State:** `13,510.26 XLM` Earn Pool TVL · `8` Live Leveraged Tokens (`BTC3L..ETH2S`, incl. Gold `XAU3L` & `EUR3L`) · `10` Live Prediction Markets · **`68` Verified Testnet Txs** · `check_conservation = true` · `150`-day TTL
- **Judge Walkthrough:** [`JUDGES.md`](./JUDGES.md) (3-minute walletless review) · **Agent Check:** [`AGENTS.md`](./AGENTS.md) · **Honesty Ledger:** [`MOCKS.md`](./MOCKS.md)

### Highlighted Live Stellar Testnet Proofs (`protocolVersion: 30`)
| Proof | Live On-Chain Transaction |
| :--- | :--- |
| **Init w/ Live Reflector + RedStone Oracles** | [`ec15ce1a…d18ed9`](https://stellar.expert/explorer/testnet/tx/ec15ce1af06f0f3cc33bea19f163148e0e30fe067082db57b903347f68d18ed9) |
| **Protocol 30 `CAP-0084` `W...` Muxed LP Deposit** | [`fcf2290a…2430e3`](https://stellar.expert/explorer/testnet/tx/fcf2290adffc8db4437fc669182b2f1db6d0f89715c399f91aac74377f2430e3) |
| **Live `BTC3L` Buy (Zero Liquidations)** | [`c2508019…02f59f`](https://stellar.expert/explorer/testnet/tx/c25080199174b58aa38e2e438b807c81251a9892403b9d6ee86bc1b5bf02f59f) |
| **Protocol 30 `CAP-0087` NIST `ML-DSA-65` Signed `XAU3L` Sell** | [`e9e11b59…12dda5`](https://stellar.expert/explorer/testnet/tx/e9e11b591026cfaec0552987753acb8681df68a5a3a3e5aed5e58dc97d12dda5) |
| **Live Multi-Oracle Prediction Settlement + Winner Claim** | [`8e65750c…4bb5c2`](https://stellar.expert/explorer/testnet/tx/8e65750c24897294fecf80681beaa91465027f1a2a684aad82e409eb784bb5c2) · [`f9573ce8…6b2626`](https://stellar.expert/explorer/testnet/tx/f9573ce862046cfe89d368e2c7f493f255726f07ce2086a6d6d38508ee6b2626) |
| **Permissionless Bonded Event Finalized + Winner Claim** | [`99090317…68cb47b`](https://stellar.expert/explorer/testnet/tx/99090317143c9150858f5bc0b274b0a329006bafb329b9ba2880a45c568cb47b) · [`80ceaf4d…292bd12`](https://stellar.expert/explorer/testnet/tx/80ceaf4d28ec6a7ea1bfeef13959b7e5b564625e5361013217a1aa149292bd12) |
| **Protocol 30 `CAP-0087` NIST `ML-DSA-65` PQ Unlock** | [`0c797e8b…4083b2`](https://stellar.expert/explorer/testnet/tx/0c797e8bb375a69739c5c01e48eba4cefbf1e2db146e5dcb2f7d4a13414083b2) |

*(All **68** verified multi-wallet transaction hashes are pinned in [`deployments/testnet.json`](./deployments/testnet.json).)*

---

## Why WICKLESS Exists
Stellar still has **zero** live native leveraged-token venues or prediction markets, and suffered a `$10.2M` single-oracle exploit in February 2026. `WICKLESS` ships one unified, modular `~2,300`-line Soroban Protocol 30 contract combining:

1. **Zero-Liquidation Leveraged Tokens (8 Live + 20-Asset Permissionless Launch):** 1-click `+3x` / `+2x` / `-2x` / `-3x` tokens (`BTC3L`, `XLM3L`, `BTC2S`, `ETH3L`, `SOL3L`, `XAU3L` Gold, `EUR3L`, `ETH2S`) with exact coin-margined `XLM3L` math, an `80%` hard exposure cap, slow-up asymmetric depth EMA, `±500 bps/s` anti-wick slew + `±25%` 300s EMA twist clamp, anti-lag fees, and exact zero-dust full redemption.
2. **Live Multi-Oracle Price Guard (Zero Mocks):** Reads live Testnet **Reflector CEX** (`CCYOZJC...`), **Reflector FX** (`CCSSOHT...`), **RedStone BTC** (`CA4ANRU...`), and **RedStone ETH** (`CBCT7A5...`) — **2-source median** on `BTC` & `ETH` and **1-source live Reflector** on `XLM`, `SOL`, `XAU`, `EUR`, and catalog altcoins/FX — rejecting stale or divergent feeds automatically.
3. **Permissionless Predictions Sharing One Earn Pool (10 Live Markets + Dedicated Dashboards):** Supports **Up/Down**, **4-Bucket Price Ranges** (auto-resolved on-chain by live oracles), and **Real-World Events** (resolved permissionlessly via `50 XLM` bonded optimistic proposals + `60s` challenge window + `ML-DSA-65` dispute backstop + 24h emergency refund guarantee). Every bet routes `80%` of fees straight to Earn Pool LPs.
4. **Protocol 30 Native Features (`CAP-0084` + `CAP-0087`):** Supports `W...` muxed institutional LP deposits (`#42`, `#101`, `#777`) and optional **NIST FIPS 204 `ML-DSA-65` Post-Quantum Vault Locks** verified natively via `env.crypto().ml_dsa_65_verify` (rejecting Ed25519 overwrites and binding `bucket_id` + `nonce`). Every write extends Persistent & Instance TTL to ~150 days.

---

## How to Run & Verify (Zero `.env` Secrets)

```bash
# 1. Install web SDK deps, run full Rust security & solvency suite + verify live conservation, TTL & all 68 Testnet txs
npm --prefix apps/web install && npm run verify:all

# 2. Build optimized Soroban Protocol 30 WASM (target: wasm32v1-none)
npm run build:contract

# 3. Run the static zero-backend web app locally
npm run dev:web
```

## Architecture
- `contracts/wickless-pool/` — Single modular Soroban Protocol 30 contract (`types.rs`, `math.rs`, `oracle.rs`, `predict.rs`, `lib.rs`, `tests.rs`)
- `apps/web/` — Static zero-backend Vite + React + TypeScript frontend talking directly to Stellar Testnet RPC & Horizon (`@stellar/stellar-sdk@17.5`, `@stellar/freighter-api`, `@noble/post-quantum`)
- `scripts/` — Live oracle probe (`probe-oracles.sh`), full deploy (`deploy-testnet.mjs`), multi-wallet proof seeder (`seed-testnet-proof.mjs`), and zero-secret verifier (`verify-testnet.mjs`)
- `deployments/testnet.json` — Pinned v2 Contract ID, `wasmHash`, live oracle addresses, and all **68** verified Testnet tx hashes
