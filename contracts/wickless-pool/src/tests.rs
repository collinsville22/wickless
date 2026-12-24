#![cfg(test)]

use soroban_sdk::{
    testutils::{Address as _, Ledger, MuxedAddress as _},
    token::StellarAssetClient,
    Address, BytesN, Env, MuxedAddress, String, Symbol, Vec,
};

use crate::types::{Error, OracleEndpoints, PredictionKind, PRICE_SCALE};
use crate::{WicklessPool, WicklessPoolClient};

fn setup() -> (Env, Address, Address, Address) {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_798_000_000);

    let admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(admin.clone());
    let token_id = sac.address();

    let pool_id = env.register(WicklessPool, ());
    let pool = WicklessPoolClient::new(&env, &pool_id);

    let dummy_oracle = Address::generate(&env);
    let oracles = OracleEndpoints {
        reflector_cex: dummy_oracle.clone(),
        reflector_pulse: dummy_oracle.clone(),
        reflector_fx: dummy_oracle.clone(),
        redstone_btc: dummy_oracle.clone(),
        redstone_eth: dummy_oracle,
        use_live_oracles: false,
    };

    let mut referees = Vec::new(&env);
    referees.push_back(BytesN::from_array(&env, &[1u8; 1952]));
    referees.push_back(BytesN::from_array(&env, &[2u8; 1952]));
    referees.push_back(BytesN::from_array(&env, &[3u8; 1952]));

    pool.init(
        &admin,
        &token_id,
        &oracles,
        &referees,
        &150,          // 1.5% max spread
        &300,          // 5 min max stale
        &15,           // 0.15% base fee
        &50_0000000,   // 50 XLM bond
        &60,           // 60s challenge window
    );

    // Seed initial test prices
    let now = env.ledger().timestamp();
    pool.set_test_price(&Symbol::new(&env, "BTC"), &(95_000 * PRICE_SCALE), &10, &3, &now);
    pool.set_test_price(&Symbol::new(&env, "XLM"), &(4_000_000), &10, &3, &now); // $0.40
    pool.set_test_price(&Symbol::new(&env, "ETH"), &(3_400 * PRICE_SCALE), &12, &3, &now);

    (env, admin, token_id, pool_id)
}

fn mint(env: &Env, token_id: &Address, to: &Address, amount: i128) {
    StellarAssetClient::new(env, token_id).mint(to, &amount);
}

#[test]
fn test_unified_pool_leveraged_tokens_and_conservation() {
    let (env, admin, token_id, pool_id) = setup();
    let pool = WicklessPoolClient::new(&env, &pool_id);

    let lp = Address::generate(&env);
    let trader = Address::generate(&env);
    mint(&env, &token_id, &lp, 10_000_0000000); // 10,000 XLM
    mint(&env, &token_id, &trader, 2_000_0000000); // 2,000 XLM

    // 1. Deposit into unified Earn Pool via normal + CAP-0084 W... Muxed Address
    let lp_shares = pool.deposit_lp(&lp, &8_000_0000000);
    assert!(lp_shares > 0);

    let mux_dest = MuxedAddress::new(pool_id.clone(), 42u64);
    let mux_shares = pool.deposit_lp_muxed(&lp, &mux_dest, &2_000_0000000);
    assert!(mux_shares > 0);
    assert_eq!(pool.get_mux_lp_total(&42u64), 2_000_0000000);

    // 2. Permissionlessly launch BTC3L (+3x), XLM3L (+3x coin-margined), BTC2S (-2x)
    let btc3l = pool.launch_token(&admin, &Symbol::new(&env, "BTC3L"), &Symbol::new(&env, "BTC"), &3);
    let xlm3l = pool.launch_token(&admin, &Symbol::new(&env, "XLM3L"), &Symbol::new(&env, "XLM"), &3);
    let btc2s = pool.launch_token(&admin, &Symbol::new(&env, "BTC2S"), &Symbol::new(&env, "BTC"), &-2);

    assert_eq!(btc3l, 0);
    assert_eq!(xlm3l, 1);
    assert_eq!(btc2s, 2);

    // 3. Trader buys 500 XLM of BTC3L and 500 XLM of XLM3L
    let s_btc = pool.buy_token(&trader, &btc3l, &500_0000000);
    let s_xlm = pool.buy_token(&trader, &xlm3l, &500_0000000);
    assert!(s_btc > 0 && s_xlm > 0);
    assert!(pool.check_conservation());

    // 4. Advance 10s; BTC rises +10%, XLM rises +10%
    env.ledger().set_timestamp(env.ledger().timestamp() + 10);
    let t2 = env.ledger().timestamp();
    pool.set_test_price(&Symbol::new(&env, "BTC"), &(104_500 * PRICE_SCALE), &10, &3, &t2);
    pool.set_test_price(&Symbol::new(&env, "XLM"), &(4_400_000), &10, &3, &t2);

    let synced_btc = pool.sync_token(&btc3l);
    let synced_xlm = pool.sync_token(&xlm3l);

    // BTC3L: ~500 * 1.30 = ~648 XLM (after 0.2% fee)
    assert!(synced_btc.bucket_xlm > 640_0000000 && synced_btc.bucket_xlm < 655_0000000);
    // XLM3L coin-margined: +10% XLM => +18.18% XLM (~589 XLM) = exact +30.00% USD!
    assert!(synced_xlm.bucket_xlm > 585_0000000 && synced_xlm.bucket_xlm < 595_0000000);
    assert!(pool.check_conservation());

    // 5. Sell BTC3L back to XLM and verify profit + conservation
    let payout = pool.sell_token(&trader, &btc3l, &s_btc, &None);
    assert!(payout > 640_0000000);
    assert!(pool.check_conservation());

    // 6. Verify exposure cap rejects oversized position (80% of 10k = 8k exposure => >2.7k of 3x fails)
    mint(&env, &token_id, &trader, 5_000_0000000);
    let res = pool.try_buy_token(&trader, &btc3l, &3_500_0000000);
    assert_eq!(res, Err(Ok(Error::ExposureCapExceeded)));
}

#[test]
fn test_oracle_guards_and_wick_stress_replay() {
    let (env, admin, token_id, pool_id) = setup();
    let pool = WicklessPoolClient::new(&env, &pool_id);

    let lp = Address::generate(&env);
    let trader = Address::generate(&env);
    mint(&env, &token_id, &lp, 5_000_0000000);
    mint(&env, &token_id, &trader, 500_0000000);
    pool.deposit_lp(&lp, &5_000_0000000);

    let btc3l = pool.launch_token(&admin, &Symbol::new(&env, "BTC3L"), &Symbol::new(&env, "BTC"), &3);

    // Divergent oracle (>150 bps spread) must revert
    let now = env.ledger().timestamp();
    pool.set_test_price(&Symbol::new(&env, "BTC"), &(95_000 * PRICE_SCALE), &250, &3, &now);
    assert_eq!(
        pool.try_buy_token(&trader, &btc3l, &100_0000000),
        Err(Ok(Error::OracleDivergence))
    );

    // Stale oracle (>300s) must revert
    pool.set_test_price(&Symbol::new(&env, "BTC"), &(95_000 * PRICE_SCALE), &10, &3, &(now - 400));
    assert_eq!(
        pool.try_buy_token(&trader, &btc3l, &100_0000000),
        Err(Ok(Error::OracleStale))
    );

    // Flash-wick -18% stress replay: classic 5x perp gets liquidated, WICKLESS 3x survives!
    let stress = pool.simulate_wick_stress(&(95_000 * PRICE_SCALE), &1_800);
    assert!(stress.classic_5x_liquidated);
    assert!(!stress.wickless_liquidated);
    assert!(stress.wickless_3x_nav_bps > 8_000); // slew clamp limits 1s flash-wick damage!
}

#[test]
fn test_predictions_price_range_and_permissionless_bonded_event() {
    let (env, _admin, token_id, pool_id) = setup();
    let pool = WicklessPoolClient::new(&env, &pool_id);

    let lp = Address::generate(&env);
    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    mint(&env, &token_id, &lp, 5_000_0000000);
    mint(&env, &token_id, &alice, 1_000_0000000);
    mint(&env, &token_id, &bob, 1_000_0000000);

    pool.deposit_lp(&lp, &5_000_0000000);
    let lp_before = pool.get_state().lp_xlm;

    let now = env.ledger().timestamp();

    // 1. 4-Outcome Price Range Prediction on BTC: <90k | 90k-95k | 95k-100k | >=100k
    let mut ranges = Vec::new(&env);
    ranges.push_back(90_000 * PRICE_SCALE);
    ranges.push_back(95_000 * PRICE_SCALE);
    ranges.push_back(100_000 * PRICE_SCALE);

    let range_id = pool.create_prediction(
        &alice,
        &String::from_str(&env, "BTC Close Range"),
        &PredictionKind::PriceRange,
        &Symbol::new(&env, "BTC"),
        &ranges,
        &4,
        &(now + 60),
    );

    pool.bet_prediction(&alice, &range_id, &2, &200_0000000); // $95k-$100k
    pool.bet_prediction(&bob, &range_id, &1, &200_0000000); // $90k-$95k

    // Prediction fees immediately increased Earn Pool LP liquidity!
    assert!(pool.get_state().lp_xlm > lp_before);

    // Advance past expiry; BTC settles at $97,500 => bucket 2 (Alice wins both stakes!)
    env.ledger().set_timestamp(now + 65);
    pool.set_test_price(&Symbol::new(&env, "BTC"), &(97_500 * PRICE_SCALE), &10, &3, &(now + 65));

    let winner = pool.resolve_price_prediction(&range_id);
    assert_eq!(winner, 2);

    let alice_payout = pool.claim_prediction(&alice, &range_id);
    assert_eq!(alice_payout, 396_0000000); // 400 - 1% fee = 396 XLM
    assert_eq!(pool.try_claim_prediction(&bob, &range_id), Err(Ok(Error::NothingToClaim)));
    assert!(pool.check_conservation());

    // 2. Permissionless Bonded Optimistic Event Market (ZERO organization needed!)
    let t_ev = env.ledger().timestamp();
    let event_id = pool.create_prediction(
        &bob,
        &String::from_str(&env, "Fed cuts rates 25bps?"),
        &PredictionKind::EventOptimistic,
        &Symbol::new(&env, "EVENT"),
        &Vec::new(&env),
        &2,
        &(t_ev + 30),
    );

    pool.bet_prediction(&alice, &event_id, &0, &100_0000000); // YES
    pool.bet_prediction(&bob, &event_id, &1, &100_0000000); // NO

    env.ledger().set_timestamp(t_ev + 35);
    pool.propose_event_outcome(&alice, &event_id, &0);

    // Cannot finalize while challenge window (60s) is active
    assert_eq!(
        pool.try_finalize_event_outcome(&event_id),
        Err(Ok(Error::ChallengeWindowActive))
    );

    // Window closes with zero challenges -> permissionlessly finalizes & returns 50 XLM bond!
    env.ledger().set_timestamp(t_ev + 100);
    let ev_winner = pool.finalize_event_outcome(&event_id);
    assert_eq!(ev_winner, 0);

    let ev_payout = pool.claim_prediction(&alice, &event_id);
    assert_eq!(ev_payout, 198_0000000);
    assert!(pool.check_conservation());
}

#[test]
fn test_pq_vault_blocks_unsigned_withdrawal() {
    let (env, _admin, token_id, pool_id) = setup();
    let pool = WicklessPoolClient::new(&env, &pool_id);

    let lp = Address::generate(&env);
    mint(&env, &token_id, &lp, 1_000_0000000);
    let shares = pool.deposit_lp(&lp, &1_000_0000000);

    // Enable Protocol 30 Post-Quantum ML-DSA-65 Vault Lock
    let pq_pk = BytesN::from_array(&env, &[7u8; 1952]);
    pool.enable_pq_vault(&lp, &pq_pk);

    // Attempting to withdraw without ML-DSA-65 signature MUST fail with VaultLocked!
    assert_eq!(
        pool.try_withdraw_lp(&lp, &shares, &None),
        Err(Ok(Error::VaultLocked))
    );
    // C-1 regression: Ed25519 alone CANNOT overwrite an already-locked PQ Vault key!
    let attacker_pk = BytesN::from_array(&env, &[9u8; 1952]);
    assert_eq!(
        pool.try_enable_pq_vault(&lp, &attacker_pk),
        Err(Ok(Error::VaultLocked))
    );
    assert!(pool.check_conservation());
}

#[test]
fn test_refund_blocks_cross_market_drain_and_post_grace_resolve() {
    let (env, _admin, token_id, pool_id) = setup();
    let pool = WicklessPoolClient::new(&env, &pool_id);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    let carol = Address::generate(&env);
    mint(&env, &token_id, &alice, 2_000_0000000);
    mint(&env, &token_id, &bob, 2_000_0000000);
    mint(&env, &token_id, &carol, 2_000_0000000);

    let now = env.ledger().timestamp();
    let mut strike = Vec::new(&env);
    strike.push_back(95_000 * PRICE_SCALE);

    // Market 0 (innocent long-dated pool) + Market 1 (short market left unresolved >24h)
    let m0 = pool.create_prediction(
        &carol,
        &String::from_str(&env, "Innocent Long Market"),
        &PredictionKind::PriceBinary,
        &Symbol::new(&env, "BTC"),
        &strike,
        &2,
        &(now + 200_000),
    );
    pool.bet_prediction(&carol, &m0, &0, &1_000_0000000);

    let m1 = pool.create_prediction(
        &alice,
        &String::from_str(&env, "Short Unresolved Market"),
        &PredictionKind::PriceBinary,
        &Symbol::new(&env, "BTC"),
        &strike,
        &2,
        &(now + 60),
    );
    pool.bet_prediction(&alice, &m1, &0, &500_0000000);
    pool.bet_prediction(&bob, &m1, &1, &500_0000000);

    // Advance past 24h refund grace period
    let t_refund = now + 60 + 86_400 + 5;
    env.ledger().set_timestamp(t_refund);
    pool.set_test_price(&Symbol::new(&env, "BTC"), &(90_000 * PRICE_SCALE), &10, &3, &t_refund);

    // Post-grace resolution MUST be rejected so Alice+Bob cannot combine refund + claim
    assert_eq!(
        pool.try_resolve_price_prediction(&m1),
        Err(Ok(Error::PredictionClosed))
    );

    // Both Alice and Bob cleanly refund their exact net stakes; Carol's market stays 100% intact
    let r_a = pool.refund_prediction(&alice, &m1);
    let r_b = pool.refund_prediction(&bob, &m1);
    assert_eq!(r_a, 495_0000000);
    assert_eq!(r_b, 495_0000000);
    assert_eq!(pool.get_prediction(&m1).total_staked_xlm, 0);
    assert_eq!(pool.get_state().total_prediction_xlm, 990_0000000);
    assert!(pool.check_conservation());
}

#[test]
fn test_dispute_timeout_refunds_bonds_and_blocks_self_challenge() {
    let (env, _admin, token_id, pool_id) = setup();
    let pool = WicklessPoolClient::new(&env, &pool_id);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    mint(&env, &token_id, &alice, 500_0000000);
    mint(&env, &token_id, &bob, 500_0000000);

    let now = env.ledger().timestamp();
    let ev = pool.create_prediction(
        &alice,
        &String::from_str(&env, "Disputed Event"),
        &PredictionKind::EventOptimistic,
        &Symbol::new(&env, "EVENT"),
        &Vec::new(&env),
        &2,
        &(now + 30),
    );
    pool.bet_prediction(&alice, &ev, &0, &100_0000000);
    pool.bet_prediction(&bob, &ev, &1, &100_0000000);

    env.ledger().set_timestamp(now + 40);
    pool.propose_event_outcome(&alice, &ev, &0);

    // H-3: Proposer cannot self-challenge
    assert_eq!(
        pool.try_challenge_event_outcome(&alice, &ev),
        Err(Ok(Error::Unauthorized))
    );

    pool.challenge_event_outcome(&bob, &ev);
    assert_eq!(pool.get_state().total_bonds_xlm, 100_0000000);

    // After 24h dispute timeout, refund cleanly returns both bonds & stakes
    env.ledger().set_timestamp(now + 40 + 86_400 + 5);
    let r_a = pool.refund_prediction(&alice, &ev);
    let r_b = pool.refund_prediction(&bob, &ev);
    assert_eq!(r_a, 99_0000000);
    assert_eq!(r_b, 99_0000000);
    assert_eq!(pool.get_state().total_bonds_xlm, 0);
    assert!(pool.check_conservation());
}

#[test]
fn test_depth_ema_flash_lp_guard_and_anomaly_withdraw_safety() {
    let (env, admin, token_id, pool_id) = setup();
    let pool = WicklessPoolClient::new(&env, &pool_id);

    let lp1 = Address::generate(&env);
    let lp2 = Address::generate(&env);
    let trader = Address::generate(&env);
    mint(&env, &token_id, &lp1, 10_000_0000000);
    mint(&env, &token_id, &lp2, 100_000_0000000);
    mint(&env, &token_id, &trader, 500_0000000);

    pool.deposit_lp(&lp1, &10_000_0000000);
    let btc3l = pool.launch_token(&admin, &Symbol::new(&env, "BTC3L"), &Symbol::new(&env, "BTC"), &3);

    // H-5: After 40 minutes of inactivity, huge flash-LP deposit MUST NOT instantaneously jump ema_depth_xlm!
    let t2 = env.ledger().timestamp() + 2_400;
    env.ledger().set_timestamp(t2);
    pool.set_test_price(&Symbol::new(&env, "BTC"), &(95_000 * PRICE_SCALE), &10, &3, &t2);
    let flash_shares = pool.deposit_lp(&lp2, &50_000_0000000);
    assert_eq!(pool.get_state().ema_depth_xlm, 10_000_0000000);

    // H-6: Withdrawing LP principal MUST NOT trigger AnomalyPauseTriggered DoS!
    pool.withdraw_lp(&lp2, &flash_shares, &None);
    pool.sync_token(&btc3l);
    assert_eq!(pool.get_config().anomaly_until, 0);

    // H-2: Full bucket exit leaves 0 dust and 0 phantom exposure
    let s = pool.buy_token(&trader, &btc3l, &200_0000000);
    let t3 = env.ledger().timestamp() + 10;
    env.ledger().set_timestamp(t3);
    pool.set_test_price(&Symbol::new(&env, "BTC"), &(104_500 * PRICE_SCALE), &10, &3, &t3);
    pool.sell_token(&trader, &btc3l, &s, &None);
    assert_eq!(pool.get_bucket(&btc3l).bucket_xlm, 0);
    assert_eq!(pool.get_state().total_exposure_xlm, 0);

    // M-1: Admin pause & fee reserve sweep preserve conservation
    pool.set_paused(&true);
    assert_eq!(
        pool.try_buy_token(&trader, &btc3l, &50_0000000),
        Err(Ok(Error::Paused))
    );
    pool.set_paused(&false);
    let treasury = Address::generate(&env);
    let swept = pool.sweep_fee_reserve(&treasury);
    assert!(swept > 0);
    assert_eq!(pool.get_state().fee_reserve_xlm, 0);
    assert!(pool.check_conservation());
}

#[test]
fn test_resolve_dispute_pq_guards() {
    let (env, _admin, token_id, pool_id) = setup();
    let pool = WicklessPoolClient::new(&env, &pool_id);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    mint(&env, &token_id, &alice, 500_0000000);
    mint(&env, &token_id, &bob, 500_0000000);

    let now = env.ledger().timestamp();
    let ev = pool.create_prediction(
        &alice,
        &String::from_str(&env, "Dispute PQ Guard Market"),
        &PredictionKind::EventOptimistic,
        &Symbol::new(&env, "EVENT"),
        &Vec::new(&env),
        &2,
        &(now + 30),
    );
    pool.bet_prediction(&alice, &ev, &0, &100_0000000);
    pool.bet_prediction(&bob, &ev, &1, &100_0000000);

    let dummy_sig = BytesN::from_array(&env, &[0u8; 3309]);

    // Must fail before the market is disputed
    assert_eq!(
        pool.try_resolve_dispute_pq(&ev, &0, &0, &dummy_sig, &1, &dummy_sig),
        Err(Ok(Error::PredictionNotDisputed))
    );

    env.ledger().set_timestamp(now + 40);
    pool.propose_event_outcome(&alice, &ev, &0);
    pool.challenge_event_outcome(&bob, &ev);

    // Invalid winning outcome index
    assert_eq!(
        pool.try_resolve_dispute_pq(&ev, &2, &0, &dummy_sig, &1, &dummy_sig),
        Err(Ok(Error::InvalidOutcomeCount))
    );
    // Duplicate referee index
    assert_eq!(
        pool.try_resolve_dispute_pq(&ev, &0, &1, &dummy_sig, &1, &dummy_sig),
        Err(Ok(Error::DuplicateReferee))
    );
    // Out-of-range referee index
    assert_eq!(
        pool.try_resolve_dispute_pq(&ev, &0, &0, &dummy_sig, &9, &dummy_sig),
        Err(Ok(Error::InvalidPostQuantumSig))
    );
    assert!(pool.check_conservation());
}
