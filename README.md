# WICKLESS

**Zero-liquidation leveraged tokens and permissionless prediction markets on Stellar — powered by one shared pool.**  
*Guarded by live multi-oracle feeds. Protected by Stellar Protocol 30 Post-Quantum vaults.*

[![Live App (Vercel)](https://img.shields.io/badge/Live_App-Vercel-126B46?style=for-the-badge&logo=vercel&logoColor=white)](https://wickless-virid.vercel.app)
[![Mirror (GitHub Pages)](https://img.shields.io/badge/Mirror-GitHub_Pages-141615?style=for-the-badge&logo=github&logoColor=white)](https://collinsville22.github.io/wickless/)
[![Watch Live Demo](https://img.shields.io/badge/Live_Demo-YouTube-C23B2B?style=for-the-badge&logo=youtube&logoColor=white)](https://youtu.be/nPquHKLUJxI)
[![Stellar Protocol 30](https://img.shields.io/badge/Stellar_Testnet-Protocol_30-4338CA?style=for-the-badge)](https://stellar.expert/explorer/testnet/contract/CDEBOLSRCL4HO3XHKBTYOW7X3HF6CFGU46VHGMYXM76SIQNBY6BJNDSM)

> **Quick Links:** [**Open Live App (Vercel)**](https://wickless-virid.vercel.app) · [**GitHub Pages Mirror**](https://collinsville22.github.io/wickless/) · [**Watch 1080p Live Demo**](https://youtu.be/nPquHKLUJxI) · [**3-Min Judge Walkthrough (`JUDGES.md`)**](./JUDGES.md) · [**Honesty Ledger (`MOCKS.md`)**](./MOCKS.md) · [**Agent Quickcheck (`AGENTS.md`)**](./AGENTS.md)

---

### Watch the Live Demo (Real Stellar Testnet Transactions, Zero Mocked Data)

[![WICKLESS Live Demo on Stellar Testnet](https://img.youtube.com/vi/nPquHKLUJxI/maxresdefault.jpg)](https://youtu.be/nPquHKLUJxI)

*Click above to watch the full walkthrough on YouTube — live `BTC3L` leveraged trade, flash-wick survival proof, permissionless prediction settlement, unified Earn Pool deposit via `CAP-0084`, and live `CAP-0087` NIST `ML-DSA-65` Post-Quantum vault lock on Stellar Testnet.*

---

## Why WICKLESS Exists

Every leverage trader knows the worst feeling in crypto: **your call is right, price drops 18% for two seconds, your 5x perp gets liquidated to zero, and five minutes later the market rallies without you.**

On Stellar, traders face three gaps at once:
1. **No native leveraged trading venue** — there is no live leveraged-token or perp desk built natively on Soroban.
2. **No native prediction market** — traders cannot bet on crypto ranges, gold, FX rates, or real-world events on-chain.
3. **Single-oracle fragility** — Stellar suffered a `$10.2M` single-oracle exploit in February 2026 because contracts trusted an unguarded price feed.

**WICKLESS solves all three in a single `52.0 KiB` Soroban Protocol 30 smart contract** (`CDEBOLSRCL4HO3XHKBTYOW7X3HF6CFGU46VHGMYXM76SIQNBY6BJNDSM`) with **zero backend servers** — the web app talks straight to Stellar Testnet RPC, Horizon, and live on-chain oracles.

| Live Metric (Stellar Testnet · Protocol 30) | Verified Value |
| :--- | :--- |
| **Live Contract ID** | [`CDEBOLSRCL4HO3XHKBTYOW7X3HF6CFGU46VHGMYXM76SIQNBY6BJNDSM`](https://stellar.expert/explorer/testnet/contract/CDEBOLSRCL4HO3XHKBTYOW7X3HF6CFGU46VHGMYXM76SIQNBY6BJNDSM) |
| **Compiled WASM Size** | `52.0 KiB` (`wasm32v1-none`, `soroban-sdk 30.1.0`, `overflow-checks = true`) |
| **Live Leveraged Tokens** | `8` deployed (`BTC3L`, `XLM3L`, `BTC2S`, `ETH3L`, `SOL3L`, `XAU3L`, `EUR3L`, `ETH2S`) + `20` live assets launchable in 1 click |
| **Live Prediction Markets** | `10` active/settled markets (Up/Down, 4-Bucket Ranges, Bonded Events) |
| **Verified On-Chain Proof** | **`68` multi-wallet Testnet transactions** · `check_conservation() === true` · `150`-day TTL |
| **Rust Solvency & Security Tests** | `8 / 8` passing (`cargo test`) |

---

## 1. Trade — Zero-Liquidation Leveraged Tokens

![WICKLESS Trade Desk on Stellar Testnet](./docs/assets/screen-trade.png)

Instead of opening a margin account, juggling funding rates, and praying a 1-second candle doesn't liquidate you, you buy a leveraged token (`BTC3L`, `ETH3L`, `SOL3L`, `XLM3L`, `XAU3L`, `EUR3L`, `BTC2S`, `ETH2S`) in one click — or launch a brand-new `+3x`, `+2x`, `-2x`, or `-3x` token on any of **20 verified live Stellar Testnet feeds** (11 crypto + Gold + 8 global currencies).

### How the Wick Guard Keeps You Alive

![How the WICKLESS Anti-Wick Guard Works](./docs/assets/wick-guard.svg)

Every time a token price syncs on-chain, `clamp_wick_price()` runs three deterministic checks before moving a single stroop of PnL:

1. **Slew-Rate Clamp (`±5%/s`, capped at `5s`):** The contract never lets an oracle jump more than `500 bps` (`5%`) per second, up to `±25%` per single update. If BTC flashes `-18%` in one second and rebounds, WICKLESS only registers `-5%`, keeping a `+3x` position at **`~85% NAV`** while a classic `5x` perp is permanently wiped out at `$0`.
2. **300-Second EMA Twist Cap (`±25%`):** Even over multiple blocks, the effective settlement price is clamped within `±25%` of the token's rolling 5-minute exponential moving average (`ema_price_e7`). Bad ticks and brief oracle manipulations cannot drain traders or LPs.
3. **1% Residual Floor (`MIN_BUCKET_RESIDUAL_BPS = 100`):** A token's pool value can never drop below `1%` in a single settlement. There are **no forced liquidations, no margin calls, and no keeper bots**.
4. **Anti-Lag Fee:** If live spot diverges from the clamped guard price during extreme volatility, the contract automatically adds a dynamic lag fee (`|raw_median − safe_price| × |L| / safe_price`, capped at `50%`) so arbitrageurs cannot front-run the clamp at LP expense.
5. **Exact Zero-Dust Full Exit:** Selling `100%` of your shares redeems the exact bucket balance down to the last stroop, leaving `0` dust and `0` phantom open interest.

> **Try it live:** On the Trade tab, switch the chart toggle to **`Flash Crash Sim`** and click **`Verify On-Chain`** — it executes `simulate_wick_stress` live on Stellar Testnet and shows Classic 5x Perp (`Liquidated`) vs. WICKLESS `+3x` side by side.

### Exact Coin-Margined Math for `XLM3L`

Most protocols get native-asset leverage wrong: if your collateral is `XLM` and you go `+3x` long `XLM`, your collateral *already* moves `1x` with XLM in USD terms. Paying a naive `3x` in XLM actually gives you `~4x` USD exposure and breaks pool accounting.

WICKLESS automatically detects coin-margined `XLM` buckets and runs the exact inverse formula in `math.rs`:

```text
Standard Linear Bucket (BTC, ETH, SOL, XAU, EUR, ...):
  ΔXLM = bucket_xlm × L × r

Coin-Margined XLM Bucket (XLM3L, XLM2L, XLM2S, XLM3S):
  ΔXLM = bucket_xlm × (L − 1) × r / (1 + r)
```

**Check the math:** Put `100 XLM` (`$40`) into `XLM3L` when `XLM = $0.40`. XLM rises `+10%` to `$0.44`:
- `ΔXLM = 100 × 2 × 0.10 / 1.10 = +18.1818 XLM` → you now hold **`118.1818 XLM`**.
- `118.1818 XLM × $0.44 = $52.00` — an **exact `+30.00%` USD gain** (`+3.00x`).

---

## 2. Predict — Permissionless Prediction Markets

![WICKLESS Prediction Markets Directory on Stellar Testnet](./docs/assets/screen-predict.png)

Anyone can launch a parimutuel prediction market on Stellar in one transaction — **no whitelist, no centralized market maker, no idle siloed liquidity**. Every market gets its own dedicated dashboard (`?tab=predict&market=<id>`) with live Reflector SEP-40 price overlays, live payout multipliers, and per-market on-chain trade history.

### Three Market Formats Built Into One Engine

| Format | Outcomes | How It Settles | Example Live on Testnet |
| :--- | :---: | :--- | :--- |
| **Up / Down** (`PriceBinary`) | `2` (`Above` / `Below` strike) | **100% automatic on-chain** via live Reflector + RedStone oracles after expiry (`resolve_price_prediction`) | *"Will SOL close above live strike in 7 days?"* |
| **Price Ranges** (`PriceRange`) | `2` to `8` contiguous buckets | **100% automatic on-chain** — maps live oracle settlement price into the winning bucket | *"Gold Spot (XAU/USD) 7-Day Settlement Range"* · *"ETH 7-Day Price Distribution"* |
| **Real-World Events** (`EventOptimistic`) | `2` to `8` custom outcomes | **Permissionless Bonded Optimistic + PQ Backstop** (zero organization needed — see below) | *"Will Stellar DeFi TVL surpass $250M this quarter?"* |

### How Real-World Events Settle Without a Centralized Company

1. **Expiry → Bonded Proposal:** Once the market closes, *anyone* can call `propose_event_outcome` by posting a **`50 XLM` bond**.
2. **`60`-Second Challenge Window:** If nobody disputes the proposal before the timer expires, *anyone* calls `finalize_event_outcome` — the outcome locks, the proposer gets their `50 XLM` bond back, and winners claim their XLM payout (`99%` of total pool, `1%` fee).
3. **Dispute Escalation (`2-of-3` Post-Quantum Quorum):** If someone disagrees, they post a matching `50 XLM` bond via `challenge_event_outcome` (proposers are blocked from self-challenging). Resolution escalates to `resolve_dispute_pq`, requiring **two distinct NIST `ML-DSA-65` referee signatures** verified natively on Protocol 30 (`WICKLESS-V1-PQ-DISPUTE`). The honest party wins both bonds (`100 XLM`).
4. **Hard Unbreakable Safety Guarantees:**
   - **24-Hour Emergency Refund (`refund_prediction`):** If *any* market is left unresolved for `24h` after expiry (or `24h` after an unresolved dispute), every bettor — and both proposers/challengers — can pull `100%` of their net stake and bonds straight back from the contract. Post-grace resolution is permanently locked so nobody can double-dip.
   - **Zero-Winner-Pool Protection:** If nobody bet on the winning bucket, all bettors automatically unlock a full stake refund so funds are never stranded.

*(On Stellar Testnet, the 3 referee pubkeys were generated with their private keys discarded so judges can verify that the trustless 24h emergency refund path cannot be hijacked by any admin.)*

---

## 3. Earn — One Unified Pool, Two Fee Engines

![WICKLESS Unified Earn Pool on Stellar Testnet](./docs/assets/screen-earn.png)

Liquidity fragmentation kills DeFi apps on emerging chains: if leveraged longs, leveraged shorts, and prediction markets each need separate pools, every pool stays shallow.

**WICKLESS merges everything into one shared XLM Earn Pool.**

![WICKLESS Unified Liquidity Pool Architecture](./docs/assets/unified-pool.svg)

### Where LP Yield Comes From
- **Leveraged Tokens:** Dynamic fee = `0.15% base + oracle_spread / 2 + anti_lag_fee` → **`80%` compounds directly into LP share value**, `20%` goes to the Protocol Fee Reserve.
- **Prediction Markets:** Flat `1.00%` entry fee on every bet → **`80%` compounds directly into LP share value**, `20%` goes to the Protocol Fee Reserve.

Every trade and every prediction bet makes the Earn Pool deeper — which increases available capacity for even larger leveraged trades.

### Five On-Chain Protections Keeping LPs Solvent

| Protection | Exact On-Chain Rule | What It Prevents |
| :--- | :--- | :--- |
| **80% Hard Exposure Cap** | `total_exposure_xlm ≤ 80% × effective_depth` (`Error #8`) | Prevents leveraged open interest from ever exceeding pool backing. |
| **20% Instant-Exit Reserve** | Withdrawals always preserve a `20%` idle buffer above active open interest (`Error #9`) | Guarantees LPs can exit smoothly without freezing traders. |
| **Slow-Up / Instant-Down Depth EMA** | `effective_depth = min(lp_xlm, ema_depth_xlm)` with a `30m` ramp-up window | Blocks flash-loan LP deposits from temporarily inflating the exposure cap (`Error #8`), while immediately tightening caps on withdrawals. |
| **8% / 10m Anomaly Breaker** | If pool trading losses exceed `8%` inside 10 minutes, new buys auto-pause for `5m` (`Error #14`) | Stops black-swan cascades while keeping sells, settlements, and LP withdrawals 100% open. Principal LP withdrawals never falsely trip the breaker. |
| **0-Stroop Conservation + Virtual Offset** | `SAC balance ≥ lp + buckets + predictions + fee_reserve + bonds` + ERC-4626 offset (`1,000`) | Proves zero insolvency on every state transition and eliminates first-depositor share-inflation attacks. |

### Protocol 30 `CAP-0084` Institutional Muxed Deposits (`W...`)
Under **Advanced Routing** in the Earn tab, deposits route through Stellar Protocol 30's native `MuxedAddress` (`deposit_lp_muxed`), tagging liquidity to sub-account IDs (`#42`, `#101`, `#777`, or any `u64` desk ID) on-chain — letting treasuries, funds, and market-making desks track per-desk LP attribution inside one shared pool without deploying separate contracts.

---

## 4. PQ Vault — Protocol 30 Post-Quantum Lock (`CAP-0087`)

![WICKLESS Quantum Vault Desk on Stellar Testnet](./docs/assets/screen-vault.png)

Today's wallets rely on Ed25519 signatures. If a device is compromised — or when quantum computers threaten elliptic-curve keys — a single stolen private key drains every LP position and leveraged token you own.

**WICKLESS uses Stellar Protocol 30's native `CAP-0087` host function (`env.crypto().ml_dsa_65_verify`) to give every user an optional, non-custodial NIST FIPS 204 `ML-DSA-65` Post-Quantum 2FA lock.**

![Protocol 30 ML-DSA-65 Post-Quantum Vault Lock Flow](./docs/assets/quantum-vault.svg)

### How It Works Under the Hood
1. **Generate in Browser (Zero Backend):** Clicking **`Enable Vault Lock`** generates a real NIST FIPS 204 `ML-DSA-65` keypair locally in your browser using `@noble/post-quantum`. Your private key never leaves the browser.
2. **Register On-Chain:** The contract stores your `1,952`-byte public key (`enable_pq_vault`). Once locked, **Ed25519 alone cannot withdraw LP, sell leveraged tokens, or even overwrite your PQ key** — Stellar rejects the transaction natively with **`Error(Contract, #15 — VaultLocked)`**.
3. **Replay-Proof Native Verification:** When you withdraw LP, sell a leveraged token, or disable the lock, your browser signs a domain-separated message (`WICKLESS-V1-PQ-VAULT` + action code + `bucket_id` + `amount` + monotonic `u64 nonce`) producing a **`3,309`-byte `ML-DSA-65` signature**. The contract verifies it natively via `env.crypto().ml_dsa_65_verify`, bumps your nonce, and releases your XLM.

> **Verify live in 1 click:** Inside the **PQ Vault** tab, click **`Test Blocked Withdrawal`** or **`Test Max-Cap Block`** to fire real adversarial transactions against the live Testnet contract and inspect the exact Soroban rejection errors (`#15` and `#8`).

---

## 5. Live Multi-Oracle Price Guard & 20-Asset Coverage

`use_live_oracles: true` is **immutable at initialization** — the admin test-price setter (`set_test_price`) is permanently disabled on the deployed contract. Every single price read hits live Stellar Testnet oracle contracts on-chain:

| Live Oracle Contract | Address (Stellar Testnet) | Role |
| :--- | :--- | :--- |
| **Reflector CEX** (`SEP-40`) | `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63` | Primary live price feed for all 11 crypto assets |
| **Reflector FX** (`SEP-40`) | `CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W` | Live spot Gold (`XAU`) & 8 global FX currencies |
| **RedStone BTC** | `CA4ANRUJLWRNEY6JT46LP2O7YM2R7HJWYWWIQUPW3WQEYXTV7GHIPC3L` | Independent secondary BTC feed (2-source median w/ Reflector) |
| **RedStone ETH** | `CBCT7A5D5SBYUNXYD223N7ODZGENYJPEK32XNVWM3DJ4YFIWQGZUHWIM` | Independent secondary ETH feed (2-source median w/ Reflector) |

- **Median + Spread Guard:** On `BTC` and `ETH`, the contract reads both Reflector and RedStone, computes the median, and reverts with `Error #12 (OracleDivergence)` if the spread exceeds `3.0%` (`300 bps`).
- **Staleness Guard:** Reverts with `Error #11 (OracleStale)` if Reflector exceeds `3,600s` (or RedStone exceeds its `14,400s` Testnet heartbeat tolerance).
- **100% Live Testnet Coverage (20 / 20 tradeable non-stablecoin assets):**
  - **Majors (4):** `BTC` *(Dual)*, `ETH` *(Dual)*, `SOL`, `XLM` *(Coin-Margined)*
  - **Altcoins (7):** `XRP`, `AVAX`, `LINK`, `UNI`, `ADA`, `DOT`, `ATOM`
  - **Gold & FX (9):** `XAU` *(Gold Spot/oz)*, `EUR`, `GBP`, `CHF`, `CAD`, `BRL`, `MXN`, `THB`, `ARS`

*(Press `/` anywhere in the app or click **`+ All 20 Assets`** to browse live prices and launch any token in 1 click.)*

---

## 6. Highlighted Live Stellar Testnet Proofs (`protocolVersion: 30`)

Every core path has been executed and verified on live Stellar Testnet across multiple wallets (**`68` total transactions** pinned in [`deployments/testnet.json`](./deployments/testnet.json)):

| On-Chain Milestone | Live Stellar Expert Transaction |
| :--- | :--- |
| **Init Contract w/ Live Reflector + RedStone Oracles** | [`ec15ce1a…d18ed9`](https://stellar.expert/explorer/testnet/tx/ec15ce1af06f0f3cc33bea19f163148e0e30fe067082db57b903347f68d18ed9) |
| **Protocol 30 `CAP-0084` `W...` Muxed LP Deposit (`#42`)** | [`fcf2290a…2430e3`](https://stellar.expert/explorer/testnet/tx/fcf2290adffc8db4437fc669182b2f1db6d0f89715c399f91aac74377f2430e3) |
| **Live `BTC3L` Buy (Zero Liquidations, Dual Oracle)** | [`c2508019…02f59f`](https://stellar.expert/explorer/testnet/tx/c25080199174b58aa38e2e438b807c81251a9892403b9d6ee86bc1b5bf02f59f) |
| **Protocol 30 `CAP-0087` NIST `ML-DSA-65` Signed `XAU3L` Sell** | [`e9e11b59…12dda5`](https://stellar.expert/explorer/testnet/tx/e9e11b591026cfaec0552987753acb8681df68a5a3a3e5aed5e58dc97d12dda5) |
| **Live Multi-Oracle Prediction Settlement + Winner Claim** | [`8e65750c…4bb5c2`](https://stellar.expert/explorer/testnet/tx/8e65750c24897294fecf80681beaa91465027f1a2a684aad82e409eb784bb5c2) · [`f9573ce8…6b2626`](https://stellar.expert/explorer/testnet/tx/f9573ce862046cfe89d368e2c7f493f255726f07ce2086a6d6d38508ee6b2626) |
| **Permissionless Bonded Event Finalized + Winner Claim** | [`99090317…68cb47b`](https://stellar.expert/explorer/testnet/tx/99090317143c9150858f5bc0b274b0a329006bafb329b9ba2880a45c568cb47b) · [`80ceaf4d…292bd12`](https://stellar.expert/explorer/testnet/tx/80ceaf4d28ec6a7ea1bfeef13959b7e5b564625e5361013217a1aa149292bd12) |
| **Protocol 30 `CAP-0087` NIST `ML-DSA-65` Vault Unlock** | [`0c797e8b…4083b2`](https://stellar.expert/explorer/testnet/tx/0c797e8bb375a69739c5c01e48eba4cefbf1e2db146e5dcb2f7d4a13414083b2) |

---

## 7. Verify Everything Locally in One Command (Zero `.env` Secrets)

```bash
# 1. Install web SDK deps, run all 8 Rust security & solvency unit tests,
#    and verify live Stellar Testnet conservation, multi-oracle BTC quote, >100d TTL, and all 68 txs
npm --prefix apps/web install && npm run verify:all

# 2. Build optimized Soroban Protocol 30 WASM (target: wasm32v1-none)
npm run build:contract

# 3. Run the zero-backend static web app locally
npm run dev:web
```

### Repository Map

```text
wickless/
├── contracts/wickless-pool/src/   # Modular Soroban Protocol 30 contract (2,380 prod LOC + 478 test LOC)
│   ├── lib.rs                     # Earn Pool, Leveraged Tokens, CAP-0084 Muxing, CAP-0087 PQ Vault, TTL
│   ├── predict.rs                 # Up/Down, 2-8 Ranges, Bonded Optimistic Events, PQ Disputes, 24h Refunds
│   ├── oracle.rs                  # Live Reflector CEX/FX + RedStone median, staleness & spread guards
│   ├── math.rs                    # Anti-wick slew/EMA clamp, coin-margined XLM3L, ERC-4626 offset math
│   ├── types.rs                   # Storage keys, state structs & 32 typed contract error codes
│   └── tests.rs                   # 8 full solvency, anti-wick, prediction, PQ vault & regression tests
├── apps/web/                      # Static zero-backend Vite + React + TypeScript app (Vercel & GH Pages)
│   └── src/
│       ├── components/desks/      # TradeDesk, PredictDesk, PredictMarketDetail, EarnDesk, PqVaultDesk
│       ├── components/charts/     # LivePriceChart, WickStressChart, StrikePriceChart, RangeHistogram
│       ├── components/common/     # 20-Asset Markets Library Modal & crisp Asset Badges
│       └── lib/                   # stellar.ts (SDK v17.5 + ML-DSA-65), math.ts, assets.ts, deployment.ts
├── scripts/                       # verify-testnet.mjs, deploy-testnet.mjs, seed-testnet-proof.mjs, probe-oracles.sh
├── deployments/testnet.json       # Pinned Contract ID, wasmHash, oracle IDs & all 68 verified Testnet tx hashes
├── vercel.json                    # Zero-config production Vercel deployment
├── JUDGES.md                      # 3-minute walletless judge walkthrough
├── MOCKS.md                       # Complete honesty ledger (zero fake data / zero hidden stubs)
└── AGENTS.md                      # Automated agent verification guide
```

---

## License

MIT — built for **Stellar Hacks: Full Orbit (Protocol 30)**.
