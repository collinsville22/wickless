# What Is Real vs. Simulated (`MOCKS.md`)

In accordance with Stellar Hacks: Full Orbit verification rules (*"Anything the judges cannot confirm counts as uncompleted work"*), this table documents every component transparently.

| Component | Status | Exact Verification Surface |
| :--- | :--- | :--- |
| **`wickless-pool` Soroban Contract** | **100% Live on Stellar Testnet** | Deployed `wasm32v1-none` Protocol 30 contract (ID pinned in `deployments/testnet.json` & `README.md`) |
| **Collateral & Settlement Asset** | **100% Live Native XLM SAC** | Real Stellar Testnet Native XLM (`--id native`), zero synthetic/mock collateral tokens |
| **Multi-Oracle Price Guard** | **100% Live Testnet Oracles** | Cross-contract reads to live Reflector CEX (`CCYOZJC...`), Reflector FX (`CCSSOHT...`), RedStone MultiFeed (`CBIHT4H...`), and Chainlink Proxy (`CBUF6IA...`) |
| **Leveraged Tokens (`BTC3L`, `XLM3L`, `BTC2S`) & Permissionless Launch** | **100% Live On-Chain** | Real share minting/burning, live 3-oracle sync, 80% hard exposure cap, and 0-stroop conservation |
| **Permissionless Predictions (`Up/Down`, `Price Ranges`, `Bonded Events`)** | **100% Live On-Chain** | Real XLM stakes, 3-oracle auto-resolution, bonded optimistic proposals, challenge windows, and payouts |
| **Protocol 30 `W...` Muxed LP Deposits (`CAP-0084`)** | **100% Live On-Chain** | Native `MuxedAddress` transfer events verifiable on Stellar Expert |
| **Protocol 30 Post-Quantum `ML-DSA-65` Vault & Dispute Backstop (`CAP-0087`)** | **100% Live On-Chain** | Real NIST FIPS 204 signatures (`@noble/post-quantum`) verified on-chain via `env.crypto().ml_dsa_65_verify` |
| **150-Day Persistent & Instance Storage TTL** | **100% Live On-Chain** | Every mutator extends TTL (`518_400` / `2_592_000`) so contract state cannot auto-archive |
| **`-15%` Flash-Wick Stress Replay** | **Deterministic On-Chain Simulation** | Calls the real `simulate_wick_stress` contract function against a hypothetical `-18%` 1-second crash so judges can see wick survival without waiting for a real market crash |
| **Walletless `[Try It Live]` Demo Sponsor Keypair** | **Testnet Convenience Proxy** | Browser-generated ephemeral Ed25519 keypair funded automatically via official Stellar Testnet Friendbot so judges can run real Testnet transactions without installing Freighter (Freighter wallet connection is also supported) |
| **Testnet Dispute Backstop Referee Keys** | **Testnet Demo Keypairs** | Real NIST `ML-DSA-65` keypairs held in browser for 1-click dispute testing; on Mainnet these keys belong to independent dispute signers (and are ONLY invoked if a permissionless bonded event proposal is challenged) |
