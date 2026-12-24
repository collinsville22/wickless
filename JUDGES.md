# Review WICKLESS in 3 Minutes (`JUDGES.md`)

**Every step below works on live Stellar Testnet without installing a wallet.**

## 1. Automated Verification (30 Seconds, Zero `.env` Secrets)
```bash
npm run verify:all
```
This runs:
- Full Soroban Rust unit & security suite (`cargo test`): 0-stroop conservation, exact `3.0x` coin-margined `XLM3L` math, `80%` exposure cap refusal, oracle divergence/staleness refusal, `-18%` flash-wick survival, 4-outcome range prediction, permissionless bonded event proposal/finalization, and Post-Quantum `ML-DSA-65` vault lock refusal.
- Live Stellar Testnet RPC verifier (`node scripts/verify-testnet.mjs`): confirms Protocol `>= 30`, live deployed Contract ID, and `SUCCESS` on every canonical transaction hash.

## 2. Live Web App Walkthrough (2 Minutes, Zero Wallet Needed)
Open the live Vercel app (link in `README.md` top 10 lines):

1. **Header — Click `[Try It Live]`:**
   - Auto-funds a fresh browser demo keypair via Stellar Testnet Friendbot (or connect Freighter).
   - Executes a real live Testnet `deposit_lp_muxed` (`CAP-0084` `W...` address) + `buy_token` on **`BTC3L`** priced by live Testnet oracles (`Reflector CEX` + `RedStone`).
   - Displays a 1-line human receipt + clickable `stellar.expert/explorer/testnet/tx/...` link.
2. **Header — Click `[See a Refusal]`:**
   - Enables a real **Protocol 30 Post-Quantum `ML-DSA-65` Vault Lock** (`CAP-0087`) on your account, then submits an **unsigned withdrawal** that fails LIVE on Stellar Testnet with `Error(Contract, #15 — VaultLocked)` — proving real on-chain enforcement!
   - Also tests a real signed `ML-DSA-65` unlock using `@noble/post-quantum` verified natively by Stellar's `env.crypto().ml_dsa_65_verify`.
3. **Tab 1 — `Trade & Predict`:**
   - Buy/Sell `BTC3L`, `XLM3L`, `BTC2S` — or click **`Launch Token`** to permissionlessly launch `ETH3L` using live Reflector + RedStone ETH oracles.
   - Bet on live **Up/Down**, **Price Range**, or **Permissionless Bonded Event** predictions sharing the exact same Earn Pool.
   - Click **`Run -18% Flash-Wick Stress`** to see Classic `5x` Perp liquidated (`-100%`) vs. `WICKLESS` `3x` surviving with zero liquidations.
4. **Tab 2 — `Earn Pool`:**
   - Deposit XLM (normal or `W...` muxed) into the single shared Earn Pool earning fees from **both** leveraged tokens and predictions, and watch the live `80%` safety cap meter.
5. **Tab 3 — `PQ Vault`:**
   - Lock/unlock your vault with a live NIST FIPS 204 **`ML-DSA-65`** Post-Quantum keypair generated in your browser.
