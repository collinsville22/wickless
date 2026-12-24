# Review WICKLESS in 3 Minutes (`JUDGES.md`)

**Every step below works on live Stellar Testnet (Protocol 30) without installing a wallet.**

## 1. Automated Verification (30 Seconds, Zero `.env` Secrets)
```bash
npm run verify:all
```
This runs:
- **Full Soroban Rust security & solvency suite (`cargo test`):** 0-stroop conservation, exact `3.0x` coin-margined `XLM3L` math, `80%` exposure cap refusal, oracle divergence/staleness refusal, `-18%` flash-wick survival, 4-outcome range prediction, permissionless bonded event lifecycle, Post-Quantum `ML-DSA-65` vault lock & Ed25519 overwrite refusal, cross-market refund drain protection, dispute-timeout bond recovery, flash-LP depth EMA protection, and admin pause/fee-sweep solvency.
- **Live Stellar Testnet verifier (`node scripts/verify-testnet.mjs`):** confirms Protocol `>= 30`, live deployed Contract ID, live `check_conservation() === true`, live multi-oracle BTC quote, `>100`-day instance TTL, and `SUCCESS` on every canonical transaction hash in `deployments/testnet.json` (with automatic Horizon fallback past RPC's 24h retention window).

## 2. Live Web App Walkthrough (2 Minutes, Zero Wallet Needed)
Open the live GitHub Pages app: [`https://collinsville22.github.io/wickless/`](https://collinsville22.github.io/wickless/)

1. **Trade Tab — Click `1-Click Live Trade` (bottom of right ticket):**
   - Auto-funds a fresh browser Demo Sponsor keypair via official Stellar Testnet Friendbot (or connect Freighter via top-right `Connect`).
   - Executes a real live Testnet `deposit_lp_muxed` (`CAP-0084` `W...` muxed address `#42`) + `buy_token` on **`BTC3L`** priced by live Reflector CEX + RedStone feeds.
   - Displays a human-readable receipt + clickable `stellar.expert/explorer/testnet/tx/...` links (also logged in the top-right Activity drawer, shortcut `A`).
2. **Trade Tab — Permissionless Launch & Flash-Wick Survival:**
   - Press `/` (or click **`Launch`**) to open the 20-asset **Oracle-Verified Token Library** (`BTC`, `ETH`, `SOL`, `XLM`, `XAU` Gold, `EUR`, `GBP`, `AVAX`, etc.) and launch a new token (e.g. `AVAX3L` or `GBP3L`) in 1 click.
   - Switch the chart toggle to **`Wick Replay`** and click **`Verify On-Chain`** to run `simulate_wick_stress` live on Stellar Testnet comparing Classic `5x` Perp (liquidated) vs. `WICKLESS` `3x` (zero liquidations).
   - Inspect the below-the-fold **`Payoff Matrix`**, **`Pool Risk & Depth`**, and **`Live On-Chain Tape`** (streaming real Soroban RPC `getEvents` transfers).
3. **Predict Tab — Individual Market Dashboards & 1-Click Live Settlement:**
   - Browse the 2-column directory (`10` live Testnet markets across Up/Down, 4-Bucket Price Ranges, and Bonded Events) or filter by **`Settle Ready`**.
   - Click any market card to open its dedicated dashboard (`?tab=predict&market=<id>`) with live Reflector SEP-40 strike overlays, parimutuel payout calculator, and per-market on-chain tape.
   - Click **`Resolve Oracle`** on the expired `Settle Ready` ETH market to trigger permissionless live oracle settlement on-chain.
4. **Earn Tab — Unified Liquidity & CAP-0084 Institutional Muxing:**
   - Deposit XLM (standard or custom CAP-0084 `W...` Mux ID) into the single shared Earn Pool earning 80% of fees from **both** leveraged tokens and predictions, and watch the live `80%` safety cap gauge.
5. **PQ Vault Tab — Protocol 30 NIST `ML-DSA-65` Post-Quantum Security (`CAP-0087`):**
   - Click **`Unsigned Withdraw Refusal (#15)`** to arm a real `1,952 B` NIST FIPS 204 `ML-DSA-65` Vault Lock and watch Stellar Testnet reject an unsigned withdrawal live with `Error(Contract, #15 — VaultLocked)`.
   - Click **`80% Exposure Cap Refusal (#8)`** to verify live Soroban exposure-cap enforcement.
   - Click **`Sign & Unlock Vault`** to generate a real `3,309 B` `ML-DSA-65` signature in the browser (`@noble/post-quantum`) and verify it natively on-chain via Stellar Protocol 30 `env.crypto().ml_dsa_65_verify`.
