# WICKLESS

**3x leveraged tokens and price predictions on Stellar. One pool.**
*Zero liquidations. Guarded by live multi-oracle feeds. Protected by Protocol 30 Post-Quantum vaults.*

- **Live App (Zero Backend):** [`https://collinsville22.github.io/wickless/`](https://collinsville22.github.io/wickless/)
- **Live Testnet Contract (Protocol 30):** [`CBJ3SZTC2FTVDTGDV673RMI23F6PK7HW7BIQZJAR3TNNSPEBWHYCH7Y4`](https://stellar.expert/explorer/testnet/contract/CBJ3SZTC2FTVDTGDV673RMI23F6PK7HW7BIQZJAR3TNNSPEBWHYCH7Y4) (`48.8 KiB` optimized WASM)
- **Judge Walkthrough:** [`JUDGES.md`](./JUDGES.md) (3-minute walletless review) · **Agent Check:** [`AGENTS.md`](./AGENTS.md) · **Honesty Ledger:** [`MOCKS.md`](./MOCKS.md)

### Verified Live Stellar Testnet Proofs (`protocolVersion: 30`)
| Proof | Live On-Chain Transaction |
| :--- | :--- |
| **Init w/ Live Reflector + RedStone Oracles** | [`128675b0…54d2f5`](https://stellar.expert/explorer/testnet/tx/128675b06f1dd0c348e359b05d3ef5e4529b3e5bdfbc00b15ca2e7b78e54d2f5) |
| **Protocol 30 `CAP-0084` `W...` Muxed LP Deposit** | [`7758cac9…2d14ea`](https://stellar.expert/explorer/testnet/tx/7758cac9a75df0e39202216c5fd48193ce0fdc12b1d1bafa4a6baad44c2d14ea) |
| **Live `BTC3L` Buy (Zero Liquidations)** | [`d68d93fb…ddc1ec`](https://stellar.expert/explorer/testnet/tx/d68d93fb431f0ee2e97ea4a2981251b3b27ca9da6e0b2498885e625296ddc1ec) |
| **Permissionless Prediction Bet (Shared Pool Fees)** | [`9b36dce6…5f91c1`](https://stellar.expert/explorer/testnet/tx/9b36dce6d3837c688e3b185c182592f0adfd291b799d8dfe2c7045ac235f91c1) |
| **Protocol 30 `CAP-0087` NIST `ML-DSA-65` PQ Unlock** | [`91c8f060…6d33e3`](https://stellar.expert/explorer/testnet/tx/91c8f0603886454b19897635d2a436749710bfd01ab6f7b39745413edc6d33e3) |

---

## Why WICKLESS Exists
Stellar still has **zero** leveraged perp tokens (`BTC3L`, `XLM3L`, `BTC2S`) and suffered a `$10.2M` single-oracle exploit in February 2026. `WICKLESS` ships one unified `~900`-line Soroban Protocol 30 contract combining:

1. **Zero-Liquidation Leveraged Tokens (`BTC3L`, `XLM3L`, `BTC2S` + Permissionless Launch):** 1-click 3x long / 2x short tokens with exact coin-margined `XLM3L` math, an `80%` hard exposure cap, asymmetric depth EMA, and a `±500 bps/s` anti-wick slew clamp.
2. **Live Multi-Oracle Price Guard (Zero Mocks):** Reads live Testnet **Reflector CEX** (`CCYOZJC...`), **Reflector FX** (`CCSSOHT...`), **RedStone BTC** (`CA4ANRU...`), and **RedStone ETH** (`CBCT7A5...`), rejecting stale or divergent feeds automatically.
3. **Permissionless Predictions Sharing One Earn Pool:** Supports **Up/Down**, **4-Bucket Price Ranges** (auto-resolved on-chain by our live oracles), and **Real-World Events** (resolved permissionlessly via `50 XLM` bonded optimistic proposals + open challenge window + `ML-DSA-65` dispute backstop). Every bet routes `80%` of fees straight to Earn Pool LPs.
4. **Protocol 30 Native Features (`CAP-0084` + `CAP-0087`):** Supports `W...` muxed institutional LP deposits and optional **NIST FIPS 204 `ML-DSA-65` Post-Quantum Vault Locks** verified natively via `env.crypto().ml_dsa_65_verify`. Every write extends Persistent & Instance TTL to ~150 days.

---

## How to Run & Verify (Zero `.env` Secrets)

```bash
# 1. Run full Rust security & solvency suite + verify all 13 live Testnet txs
npm run verify:all

# 2. Build optimized Soroban Protocol 30 WASM (target: wasm32v1-none)
npm run build:contract

# 3. Run the static zero-backend web app locally
npm --prefix apps/web install && npm run dev:web
```

## Architecture
- `contracts/wickless-pool/` — Single modular Soroban Protocol 30 contract (`types.rs`, `math.rs`, `oracle.rs`, `predict.rs`, `lib.rs`, `tests.rs`)
- `apps/web/` — Static zero-backend Vite + React + TypeScript frontend talking directly to Stellar Testnet RPC (`@stellar/stellar-sdk`, `@stellar/freighter-api`, `@noble/post-quantum`)
- `scripts/` — Live Testnet oracle probe (`probe-oracles.sh`), full deploy script (`deploy-testnet.mjs`), and zero-secret verifier (`verify-testnet.mjs`)
- `deployments/testnet.json` — Pinned Contract ID, live oracle addresses, and 13 verified Testnet tx hashes
