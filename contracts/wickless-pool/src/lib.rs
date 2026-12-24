#![no_std]

mod math;
mod oracle;
mod predict;
mod types;

#[cfg(test)]
mod tests;

use soroban_sdk::{
    contract, contractimpl, token::TokenClient, xdr::ToXdr, Address, Bytes, BytesN, Env, Map,
    MuxedAddress, String, Symbol, Vec,
};

use crate::math::{
    clamp_wick_price, compute_bucket_pnl_delta, compute_exec_fee_bps, compute_lag_fee_bps,
    compute_mint_shares, compute_redeem_assets, update_asymmetric_depth_ema,
};
use crate::oracle::fetch_guarded_price;
use crate::predict::{
    bet_prediction_inner, challenge_event_outcome_inner, claim_prediction_inner,
    create_prediction_inner, finalize_event_outcome_inner, propose_event_outcome_inner,
    refund_unresolved_inner, resolve_dispute_pq_inner, resolve_price_prediction_inner,
};
use crate::types::{
    bump_instance, set_persistent, DataKey, Error, LeverageBucket, OracleEndpoints, OracleQuote,
    PoolConfig, PoolState, PqVaultLock, PredictionKind, PredictionMarket, StressReplayResult,
    ANOMALY_COOLDOWN_SEC, ANOMALY_LOSS_BPS, ANOMALY_WINDOW_SEC, BPS_DENOM, MAX_EXPOSURE_BPS,
    PQ_VAULT_CONTEXT, REFUND_GRACE_SEC,
};

#[contract]
pub struct WicklessPool;

fn bucket_exposure_xlm(bucket_xlm: i128, target_lev: i128, is_coin_margined: bool) -> i128 {
    let eff = if is_coin_margined {
        target_lev.saturating_sub(1).abs()
    } else {
        target_lev.abs()
    };
    bucket_xlm.saturating_mul(eff)
}

fn require_pq_if_locked(
    env: &Env,
    owner: &Address,
    action_tag: u8,
    target_id: u32,
    amount_or_shares: i128,
    pq_sig: Option<BytesN<3309>>,
) -> Result<(), Error> {
    let key = DataKey::PqVault(owner.clone());
    if let Some(mut lock) = env.storage().persistent().get::<DataKey, PqVaultLock>(&key) {
        if lock.locked {
            let sig = pq_sig.ok_or(Error::VaultLocked)?;
            let mut msg = env.current_contract_address().to_xdr(env);
            msg.append(&owner.clone().to_xdr(env));
            msg.append(&Bytes::from_slice(env, &lock.nonce.to_be_bytes()));
            msg.append(&Bytes::from_slice(env, &[action_tag]));
            msg.append(&Bytes::from_slice(env, &target_id.to_be_bytes()));
            msg.append(&Bytes::from_slice(env, &amount_or_shares.to_be_bytes()));
            let ctx = Bytes::from_slice(env, PQ_VAULT_CONTEXT);

            // Native Protocol 30 NIST FIPS 204 ML-DSA-65 verification
            env.crypto().ml_dsa_65_verify(&lock.pq_pk, &msg, &sig, &ctx);
            lock.nonce = lock.nonce.checked_add(1).ok_or(Error::InvalidAmount)?;
            set_persistent(env, &key, &lock);
        }
    }
    Ok(())
}

fn sync_bucket_with_quote(
    env: &Env,
    config: &mut PoolConfig,
    state: &mut PoolState,
    bucket: &mut LeverageBucket,
    quote: &OracleQuote,
) {
    let now = env.ledger().timestamp();
    let dt = now.saturating_sub(bucket.last_update_ts);

    let (safe_price, new_ema) =
        clamp_wick_price(quote.median_price_e7, bucket.last_price_e7, bucket.ema_price_e7, dt);

    let old_exp = bucket_exposure_xlm(bucket.bucket_xlm, bucket.target_lev, bucket.is_coin_margined);

    let delta = compute_bucket_pnl_delta(
        bucket.bucket_xlm,
        bucket.target_lev,
        bucket.is_coin_margined,
        bucket.last_price_e7,
        safe_price,
        state.lp_xlm,
    );

    if delta != 0 {
        bucket.bucket_xlm = bucket.bucket_xlm.saturating_add(delta);
        state.total_bucket_xlm = state.total_bucket_xlm.saturating_add(delta);
        state.lp_xlm = state.lp_xlm.saturating_sub(delta);
        bucket.rebalance_count = bucket.rebalance_count.saturating_add(1);
    }

    let new_exp = bucket_exposure_xlm(bucket.bucket_xlm, bucket.target_lev, bucket.is_coin_margined);
    state.total_exposure_xlm = state
        .total_exposure_xlm
        .saturating_sub(old_exp)
        .saturating_add(new_exp);

    if delta != 0 || bucket.bucket_xlm == 0 {
        bucket.last_price_e7 = safe_price;
    }
    bucket.ema_price_e7 = new_ema;
    bucket.last_update_ts = now;

    // 10-minute anomaly loss guard (>8% pool drawdown pauses new risk opening for 5 min)
    if now.saturating_sub(state.peak_lp_ts) > ANOMALY_WINDOW_SEC || state.lp_xlm > state.peak_lp_xlm_10m
    {
        state.peak_lp_xlm_10m = state.lp_xlm;
        state.peak_lp_ts = now;
    } else if state.peak_lp_xlm_10m > 0 {
        let loss_bps = state
            .peak_lp_xlm_10m
            .saturating_sub(state.lp_xlm)
            .saturating_mul(BPS_DENOM)
            / state.peak_lp_xlm_10m;
        if loss_bps > ANOMALY_LOSS_BPS {
            config.anomaly_until = now.saturating_add(ANOMALY_COOLDOWN_SEC);
            env.storage().instance().set(&DataKey::Config, config);
        }
    }

    // Asymmetric depth EMA update
    let depth_dt = now.saturating_sub(state.ema_depth_ts);
    state.ema_depth_xlm = update_asymmetric_depth_ema(state.ema_depth_xlm, state.lp_xlm, depth_dt);
    state.ema_depth_ts = now;
}

fn sync_bucket_internal(
    env: &Env,
    config: &mut PoolConfig,
    state: &mut PoolState,
    bucket: &mut LeverageBucket,
) -> Result<OracleQuote, Error> {
    let quote = fetch_guarded_price(env, config, &bucket.asset)?;
    sync_bucket_with_quote(env, config, state, bucket, &quote);
    Ok(quote)
}

/// Sync all funded buckets (caching at most one oracle read per underlying asset) before
/// LP mint/burn to prevent JIT LP sandwiching and stale-NAV LP exit front-running.
fn sync_active_buckets(
    env: &Env,
    config: &mut PoolConfig,
    state: &mut PoolState,
) {
    let now = env.ledger().timestamp();
    let mut quote_cache: Map<Symbol, OracleQuote> = Map::new(env);
    let count = state.next_bucket_id.min(16);
    for id in 0..count {
        let bkey = DataKey::Bucket(id);
        let Some(mut bucket) = env.storage().persistent().get::<DataKey, LeverageBucket>(&bkey) else {
            continue;
        };
        if bucket.bucket_xlm <= 0 || bucket.last_update_ts >= now {
            continue;
        }
        let quote_opt = if let Some(cached) = quote_cache.get(bucket.asset.clone()) {
            Some(cached)
        } else if let Ok(fresh) = fetch_guarded_price(env, config, &bucket.asset) {
            quote_cache.set(bucket.asset.clone(), fresh.clone());
            Some(fresh)
        } else {
            None
        };
        if let Some(quote) = quote_opt {
            sync_bucket_with_quote(env, config, state, &mut bucket, &quote);
            set_persistent(env, &bkey, &bucket);
        }
    }
}

#[contractimpl]
impl WicklessPool {
    /// Initialize the unified WICKLESS pool (call once on deploy).
    pub fn init(
        env: Env,
        admin: Address,
        token: Address,
        oracles: OracleEndpoints,
        pq_referees: Vec<BytesN<1952>>,
        max_spread_bps: i128,
        max_stale_sec: u64,
        base_fee_bps: i128,
        bond_amount: i128,
        challenge_window_sec: u64,
    ) -> Result<(), Error> {
        if env.storage().instance().has(&DataKey::Config) {
            return Err(Error::AlreadyInitialized);
        }
        admin.require_auth();

        let now = env.ledger().timestamp();
        let config = PoolConfig {
            token,
            admin,
            pq_referees,
            oracles,
            max_spread_bps,
            max_stale_sec,
            base_fee_bps,
            bond_amount,
            challenge_window_sec,
            paused: false,
            anomaly_until: 0,
        };
        let state = PoolState {
            lp_xlm: 0,
            lp_total_shares: 0,
            fee_reserve_xlm: 0,
            ema_depth_xlm: 0,
            ema_depth_ts: now,
            peak_lp_xlm_10m: 0,
            peak_lp_ts: now,
            total_bucket_xlm: 0,
            total_exposure_xlm: 0,
            total_prediction_xlm: 0,
            total_bonds_xlm: 0,
            next_bucket_id: 0,
            next_prediction_id: 0,
        };

        env.storage().instance().set(&DataKey::Config, &config);
        env.storage().instance().set(&DataKey::State, &state);
        bump_instance(&env);
        Ok(())
    }

    // -------------------------------------------------------------------------
    // 1. UNIFIED EARN POOL (Native XLM on Testnet; Yielding T-Bill Ready on Mainnet)
    // -------------------------------------------------------------------------

    /// Deposit XLM into the shared Earn Pool to earn fees from leveraged tokens + predictions.
    pub fn deposit_lp(env: Env, from: Address, amount: i128) -> Result<i128, Error> {
        from.require_auth();
        Self::deposit_lp_common(&env, &from, MuxedAddress::from(&env.current_contract_address()), amount, None)
    }

    /// Protocol 30 CAP-0084: Institutional W... Muxed Contract Deposit into the Earn Pool.
    pub fn deposit_lp_muxed(
        env: Env,
        from: Address,
        mux_dest: MuxedAddress,
        amount: i128,
    ) -> Result<i128, Error> {
        from.require_auth();
        if mux_dest.address() != env.current_contract_address() {
            return Err(Error::InvalidMuxTarget);
        }
        let mux_id = mux_dest.id().ok_or(Error::InvalidMuxTarget)?;
        Self::deposit_lp_common(&env, &from, mux_dest, amount, Some(mux_id))
    }

    fn deposit_lp_common(
        env: &Env,
        from: &Address,
        dest: MuxedAddress,
        amount: i128,
        mux_id: Option<u64>,
    ) -> Result<i128, Error> {
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let mut config: PoolConfig = env
            .storage()
            .instance()
            .get(&DataKey::Config)
            .ok_or(Error::NotInitialized)?;
        if config.paused {
            return Err(Error::Paused);
        }

        let mut state: PoolState = env
            .storage()
            .instance()
            .get(&DataKey::State)
            .ok_or(Error::NotInitialized)?;

        // Sync active buckets before pricing LP shares (prevents JIT LP sandwiching)
        sync_active_buckets(env, &mut config, &mut state);

        let token = TokenClient::new(env, &config.token);
        token.transfer(from, &dest, &amount);

        let shares = compute_mint_shares(amount, state.lp_total_shares, state.lp_xlm);
        if shares <= 0 {
            return Err(Error::InvalidAmount);
        }

        let now = env.ledger().timestamp();
        let old_lp_xlm = state.lp_xlm;
        let dt = now.saturating_sub(state.ema_depth_ts);
        // Update slow-up depth EMA against pre-deposit depth so inactivity cannot bypass flash-LP guard
        if old_lp_xlm == 0 {
            state.ema_depth_xlm = amount;
        } else {
            state.ema_depth_xlm = update_asymmetric_depth_ema(state.ema_depth_xlm, old_lp_xlm, dt);
        }
        state.ema_depth_ts = now;

        state.lp_xlm = state.lp_xlm.saturating_add(amount);
        state.lp_total_shares = state.lp_total_shares.saturating_add(shares);
        if state.lp_xlm > state.peak_lp_xlm_10m {
            state.peak_lp_xlm_10m = state.lp_xlm;
            state.peak_lp_ts = now;
        }

        let share_key = DataKey::LpShares(from.clone());
        let prev_shares: i128 = env.storage().persistent().get(&share_key).unwrap_or(0);
        set_persistent(env, &share_key, &(prev_shares.saturating_add(shares)));

        if let Some(id) = mux_id {
            let mkey = DataKey::MuxLpTotal(id);
            let prev_mux: i128 = env.storage().persistent().get(&mkey).unwrap_or(0);
            set_persistent(env, &mkey, &(prev_mux.saturating_add(amount)));
        }

        env.storage().instance().set(&DataKey::State, &state);
        bump_instance(env);
        Ok(shares)
    }

    /// Withdraw from the Earn Pool (protected by optional Post-Quantum ML-DSA-65 Vault Lock).
    pub fn withdraw_lp(
        env: Env,
        owner: Address,
        shares: i128,
        pq_sig: Option<BytesN<3309>>,
    ) -> Result<i128, Error> {
        owner.require_auth();
        if shares <= 0 {
            return Err(Error::InvalidAmount);
        }
        require_pq_if_locked(&env, &owner, 1u8, 0u32, shares, pq_sig)?;

        let mut config: PoolConfig = env
            .storage()
            .instance()
            .get(&DataKey::Config)
            .ok_or(Error::NotInitialized)?;
        let mut state: PoolState = env
            .storage()
            .instance()
            .get(&DataKey::State)
            .ok_or(Error::NotInitialized)?;

        // Sync active buckets before LP exit (prevents stale-NAV front-running)
        sync_active_buckets(&env, &mut config, &mut state);

        let share_key = DataKey::LpShares(owner.clone());
        let user_shares: i128 = env.storage().persistent().get(&share_key).unwrap_or(0);
        if user_shares < shares {
            return Err(Error::InsufficientShares);
        }

        let assets = compute_redeem_assets(shares, state.lp_total_shares, state.lp_xlm);
        if assets <= 0 {
            return Err(Error::InsufficientPoolLiquidity);
        }

        let remaining_lp = state.lp_xlm.saturating_sub(assets);
        if state.total_exposure_xlm.saturating_mul(BPS_DENOM)
            > remaining_lp.saturating_mul(MAX_EXPOSURE_BPS)
        {
            return Err(Error::ExposureCapExceeded);
        }

        state.lp_xlm = remaining_lp;
        state.lp_total_shares = state.lp_total_shares.saturating_sub(shares);
        let now = env.ledger().timestamp();
        state.ema_depth_xlm = update_asymmetric_depth_ema(state.ema_depth_xlm, state.lp_xlm, 0);
        state.ema_depth_ts = now;
        // Adjust 10m peak down by withdrawn principal so honest LP withdrawals cannot DoS anomaly pause
        state.peak_lp_xlm_10m = state
            .peak_lp_xlm_10m
            .saturating_sub(assets)
            .max(state.lp_xlm);

        set_persistent(&env, &share_key, &(user_shares.saturating_sub(shares)));
        env.storage().instance().set(&DataKey::State, &state);

        let token = TokenClient::new(&env, &config.token);
        token.transfer(
            &env.current_contract_address(),
            &MuxedAddress::from(&owner),
            &assets,
        );
        bump_instance(&env);
        Ok(assets)
    }

    // -------------------------------------------------------------------------
    // 2. LEVERAGED TOKENS (Zero Liquidations + Permissionless Launch)
    // -------------------------------------------------------------------------

    /// Permissionlessly launch a new leveraged token (e.g. BTC3L, XLM3L, BTC2S, ETH3L).
    /// Requires live multi-oracle availability for `asset` and leverage in {-3, -2, +2, +3}.
    pub fn launch_token(
        env: Env,
        creator: Address,
        name: Symbol,
        asset: Symbol,
        target_lev: i128,
    ) -> Result<u32, Error> {
        creator.require_auth();
        if !matches!(target_lev, -3 | -2 | 2 | 3) {
            return Err(Error::InvalidLeverage);
        }

        let config: PoolConfig = env
            .storage()
            .instance()
            .get(&DataKey::Config)
            .ok_or(Error::NotInitialized)?;
        if config.paused {
            return Err(Error::Paused);
        }

        let sym_key = DataKey::SymbolBucket(name.clone());
        if env.storage().persistent().has(&sym_key) {
            return Err(Error::DuplicateSymbol);
        }

        // Verify live oracle prices this asset right now
        let quote = fetch_guarded_price(&env, &config, &asset)?;
        let now = env.ledger().timestamp();

        let mut state: PoolState = env
            .storage()
            .instance()
            .get(&DataKey::State)
            .ok_or(Error::NotInitialized)?;
        let bucket_id = state.next_bucket_id;
        state.next_bucket_id = state
            .next_bucket_id
            .checked_add(1)
            .ok_or(Error::InvalidAmount)?;

        let is_coin_margined = asset == Symbol::new(&env, "XLM");
        let bucket = LeverageBucket {
            id: bucket_id,
            name: name.clone(),
            asset,
            target_lev,
            is_coin_margined,
            bucket_xlm: 0,
            total_shares: 0,
            last_price_e7: quote.median_price_e7,
            ema_price_e7: quote.median_price_e7,
            last_update_ts: now,
            cumulative_fees_xlm: 0,
            rebalance_count: 0,
        };

        env.storage().instance().set(&DataKey::State, &state);
        set_persistent(&env, &DataKey::Bucket(bucket_id), &bucket);
        set_persistent(&env, &sym_key, &bucket_id);
        bump_instance(&env);
        Ok(bucket_id)
    }

    /// Buy leveraged token shares (1-click, zero liquidation price, guarded by live multi-oracle median).
    pub fn buy_token(env: Env, trader: Address, bucket_id: u32, amount: i128) -> Result<i128, Error> {
        trader.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        let mut config: PoolConfig = env
            .storage()
            .instance()
            .get(&DataKey::Config)
            .ok_or(Error::NotInitialized)?;
        if config.paused {
            return Err(Error::Paused);
        }
        if env.ledger().timestamp() < config.anomaly_until {
            return Err(Error::AnomalyPauseTriggered);
        }

        let mut state: PoolState = env
            .storage()
            .instance()
            .get(&DataKey::State)
            .ok_or(Error::NotInitialized)?;
        let mut bucket: LeverageBucket = env
            .storage()
            .persistent()
            .get(&DataKey::Bucket(bucket_id))
            .ok_or(Error::TokenNotFound)?;

        let quote = sync_bucket_internal(&env, &mut config, &mut state, &mut bucket)?;
        if env.ledger().timestamp() < config.anomaly_until {
            return Err(Error::AnomalyPauseTriggered);
        }

        let lag_bps = compute_lag_fee_bps(quote.median_price_e7, bucket.last_price_e7, bucket.target_lev);
        let fee_bps = compute_exec_fee_bps(config.base_fee_bps, quote.spread_bps)
            .saturating_add(lag_bps)
            .min(5_000);
        let fee = amount.saturating_mul(fee_bps) / BPS_DENOM;
        let lp_fee = fee.saturating_mul(80) / 100;
        let reserve_fee = fee.saturating_sub(lp_fee);
        let net_xlm = amount.saturating_sub(fee);
        if net_xlm <= 0 {
            return Err(Error::InvalidAmount);
        }

        // Enforce 80% hard exposure cap against asymmetric depth EMA
        let added_exp = bucket_exposure_xlm(net_xlm, bucket.target_lev, bucket.is_coin_margined);
        let new_total_exp = state.total_exposure_xlm.saturating_add(added_exp);
        let eff_depth = state.lp_xlm.min(state.ema_depth_xlm);
        if new_total_exp.saturating_mul(BPS_DENOM) > eff_depth.saturating_mul(MAX_EXPOSURE_BPS) {
            return Err(Error::ExposureCapExceeded);
        }

        let token = TokenClient::new(&env, &config.token);
        token.transfer(
            &trader,
            &MuxedAddress::from(&env.current_contract_address()),
            &amount,
        );

        let shares = compute_mint_shares(net_xlm, bucket.total_shares, bucket.bucket_xlm);
        if shares <= 0 {
            return Err(Error::InvalidAmount);
        }

        bucket.bucket_xlm = bucket.bucket_xlm.saturating_add(net_xlm);
        bucket.total_shares = bucket.total_shares.saturating_add(shares);
        bucket.cumulative_fees_xlm = bucket.cumulative_fees_xlm.saturating_add(fee);

        state.total_bucket_xlm = state.total_bucket_xlm.saturating_add(net_xlm);
        state.total_exposure_xlm = new_total_exp;
        state.lp_xlm = state.lp_xlm.saturating_add(lp_fee);
        state.fee_reserve_xlm = state.fee_reserve_xlm.saturating_add(reserve_fee);

        let ukey = DataKey::BucketShares(bucket_id, trader);
        let prev_u: i128 = env.storage().persistent().get(&ukey).unwrap_or(0);
        set_persistent(&env, &ukey, &(prev_u.saturating_add(shares)));
        set_persistent(&env, &DataKey::Bucket(bucket_id), &bucket);
        env.storage().instance().set(&DataKey::State, &state);
        bump_instance(&env);

        Ok(shares)
    }

    /// Sell leveraged token shares back to XLM (protected by optional Post-Quantum Vault Lock).
    pub fn sell_token(
        env: Env,
        trader: Address,
        bucket_id: u32,
        shares: i128,
        pq_sig: Option<BytesN<3309>>,
    ) -> Result<i128, Error> {
        trader.require_auth();
        if shares <= 0 {
            return Err(Error::InvalidAmount);
        }
        require_pq_if_locked(&env, &trader, 2u8, bucket_id, shares, pq_sig)?;

        let mut config: PoolConfig = env
            .storage()
            .instance()
            .get(&DataKey::Config)
            .ok_or(Error::NotInitialized)?;
        let mut state: PoolState = env
            .storage()
            .instance()
            .get(&DataKey::State)
            .ok_or(Error::NotInitialized)?;
        let mut bucket: LeverageBucket = env
            .storage()
            .persistent()
            .get(&DataKey::Bucket(bucket_id))
            .ok_or(Error::TokenNotFound)?;

        let ukey = DataKey::BucketShares(bucket_id, trader.clone());
        let user_shares: i128 = env.storage().persistent().get(&ukey).unwrap_or(0);
        if user_shares < shares {
            return Err(Error::InsufficientShares);
        }

        let quote = sync_bucket_internal(&env, &mut config, &mut state, &mut bucket)?;

        let gross_xlm = compute_redeem_assets(shares, bucket.total_shares, bucket.bucket_xlm);
        if gross_xlm <= 0 {
            return Err(Error::InsufficientPoolLiquidity);
        }

        let lag_bps = compute_lag_fee_bps(quote.median_price_e7, bucket.last_price_e7, bucket.target_lev);
        let fee_bps = compute_exec_fee_bps(config.base_fee_bps, quote.spread_bps)
            .saturating_add(lag_bps)
            .min(5_000);
        let fee = gross_xlm.saturating_mul(fee_bps) / BPS_DENOM;
        let lp_fee = fee.saturating_mul(80) / 100;
        let reserve_fee = fee.saturating_sub(lp_fee);
        let payout = gross_xlm.saturating_sub(fee);

        let removed_exp = bucket_exposure_xlm(gross_xlm, bucket.target_lev, bucket.is_coin_margined);
        bucket.bucket_xlm = bucket.bucket_xlm.saturating_sub(gross_xlm);
        bucket.total_shares = bucket.total_shares.saturating_sub(shares);
        bucket.cumulative_fees_xlm = bucket.cumulative_fees_xlm.saturating_add(fee);

        state.total_bucket_xlm = state.total_bucket_xlm.saturating_sub(gross_xlm);
        state.total_exposure_xlm = state.total_exposure_xlm.saturating_sub(removed_exp);
        state.lp_xlm = state.lp_xlm.saturating_add(lp_fee);
        state.fee_reserve_xlm = state.fee_reserve_xlm.saturating_add(reserve_fee);

        set_persistent(&env, &ukey, &(user_shares.saturating_sub(shares)));
        set_persistent(&env, &DataKey::Bucket(bucket_id), &bucket);
        env.storage().instance().set(&DataKey::State, &state);

        let token = TokenClient::new(&env, &config.token);
        token.transfer(
            &env.current_contract_address(),
            &MuxedAddress::from(&trader),
            &payout,
        );
        bump_instance(&env);

        Ok(payout)
    }

    /// Permissionlessly sync & rebalance any leveraged token bucket to the live multi-oracle median.
    pub fn sync_token(env: Env, bucket_id: u32) -> Result<LeverageBucket, Error> {
        let mut config: PoolConfig = env
            .storage()
            .instance()
            .get(&DataKey::Config)
            .ok_or(Error::NotInitialized)?;
        let mut state: PoolState = env
            .storage()
            .instance()
            .get(&DataKey::State)
            .ok_or(Error::NotInitialized)?;
        let mut bucket: LeverageBucket = env
            .storage()
            .persistent()
            .get(&DataKey::Bucket(bucket_id))
            .ok_or(Error::TokenNotFound)?;

        sync_bucket_internal(&env, &mut config, &mut state, &mut bucket)?;
        set_persistent(&env, &DataKey::Bucket(bucket_id), &bucket);
        env.storage().instance().set(&DataKey::State, &state);
        bump_instance(&env);
        Ok(bucket)
    }

    // -------------------------------------------------------------------------
    // 3. PERMISSIONLESS PREDICTIONS (Up/Down, Price Ranges, Bonded Events)
    // -------------------------------------------------------------------------

    pub fn create_prediction(
        env: Env,
        creator: Address,
        title: String,
        kind: PredictionKind,
        asset: Symbol,
        thresholds_e7: Vec<i128>,
        outcome_count: u32,
        expiry_ts: u64,
    ) -> Result<u32, Error> {
        if kind != PredictionKind::EventOptimistic {
            let config: PoolConfig = env
                .storage()
                .instance()
                .get(&DataKey::Config)
                .ok_or(Error::NotInitialized)?;
            fetch_guarded_price(&env, &config, &asset)?;
        }
        create_prediction_inner(
            &env,
            creator,
            title,
            kind,
            asset,
            thresholds_e7,
            outcome_count,
            expiry_ts,
        )
    }

    pub fn bet_prediction(
        env: Env,
        bettor: Address,
        market_id: u32,
        outcome: u32,
        amount: i128,
    ) -> Result<i128, Error> {
        bet_prediction_inner(&env, bettor, market_id, outcome, amount)
    }

    pub fn resolve_price_prediction(env: Env, market_id: u32) -> Result<u32, Error> {
        let config: PoolConfig = env
            .storage()
            .instance()
            .get(&DataKey::Config)
            .ok_or(Error::NotInitialized)?;
        let market: PredictionMarket = env
            .storage()
            .persistent()
            .get(&DataKey::Prediction(market_id))
            .ok_or(Error::PredictionNotFound)?;
        if market.resolved {
            return Err(Error::PredictionAlreadyResolved);
        }
        let now = env.ledger().timestamp();
        if market.cancelled || now >= market.expiry_ts.saturating_add(REFUND_GRACE_SEC) {
            return Err(Error::PredictionClosed);
        }
        if now < market.expiry_ts {
            return Err(Error::PredictionNotExpired);
        }
        if market.kind == PredictionKind::EventOptimistic {
            return Err(Error::InvalidOutcomeCount);
        }
        let quote = fetch_guarded_price(&env, &config, &market.asset)?;
        resolve_price_prediction_inner(&env, market_id, quote)
    }

    pub fn propose_event_outcome(
        env: Env,
        proposer: Address,
        market_id: u32,
        outcome: u32,
    ) -> Result<(), Error> {
        propose_event_outcome_inner(&env, proposer, market_id, outcome)
    }

    pub fn finalize_event_outcome(env: Env, market_id: u32) -> Result<u32, Error> {
        finalize_event_outcome_inner(&env, market_id)
    }

    pub fn challenge_event_outcome(
        env: Env,
        challenger: Address,
        market_id: u32,
    ) -> Result<(), Error> {
        challenge_event_outcome_inner(&env, challenger, market_id)
    }

    pub fn resolve_dispute_pq(
        env: Env,
        market_id: u32,
        winning_outcome: u32,
        ref_idx_a: u32,
        sig_a: BytesN<3309>,
        ref_idx_b: u32,
        sig_b: BytesN<3309>,
    ) -> Result<Address, Error> {
        resolve_dispute_pq_inner(
            &env,
            market_id,
            winning_outcome,
            ref_idx_a,
            sig_a,
            ref_idx_b,
            sig_b,
        )
    }

    pub fn claim_prediction(env: Env, bettor: Address, market_id: u32) -> Result<i128, Error> {
        claim_prediction_inner(&env, bettor, market_id)
    }

    pub fn refund_prediction(env: Env, bettor: Address, market_id: u32) -> Result<i128, Error> {
        refund_unresolved_inner(&env, bettor, market_id)
    }

    // -------------------------------------------------------------------------
    // 4. PROTOCOL 30 POST-QUANTUM VAULT LOCK (ML-DSA-65, ZERO KYC)
    // -------------------------------------------------------------------------

    /// Lock your LP & leveraged-token withdrawals behind a NIST FIPS 204 ML-DSA-65 key.
    /// Rejects Ed25519 overwrites while already locked so a compromised classic key cannot bypass PQ lock.
    pub fn enable_pq_vault(env: Env, owner: Address, pq_pk: BytesN<1952>) -> Result<(), Error> {
        owner.require_auth();
        let key = DataKey::PqVault(owner);
        let prev_nonce = if let Some(existing) =
            env.storage().persistent().get::<DataKey, PqVaultLock>(&key)
        {
            if existing.locked {
                return Err(Error::VaultLocked);
            }
            existing.nonce
        } else {
            0
        };
        set_persistent(
            &env,
            &key,
            &PqVaultLock {
                pq_pk,
                locked: true,
                nonce: prev_nonce,
            },
        );
        bump_instance(&env);
        Ok(())
    }

    /// Unlock your Post-Quantum Vault by proving ownership of the ML-DSA-65 key on-chain.
    pub fn unlock_pq_vault(env: Env, owner: Address, pq_sig: BytesN<3309>) -> Result<(), Error> {
        owner.require_auth();
        require_pq_if_locked(&env, &owner, 3u8, 0u32, 0i128, Some(pq_sig))?;
        let key = DataKey::PqVault(owner);
        if let Some(mut lock) = env.storage().persistent().get::<DataKey, PqVaultLock>(&key) {
            lock.locked = false;
            set_persistent(&env, &key, &lock);
        }
        bump_instance(&env);
        Ok(())
    }

    /// Admin emergency circuit breaker (blocks new deposits/buys/bets while withdrawals & sells remain open).
    pub fn set_paused(env: Env, paused: bool) -> Result<(), Error> {
        let mut config: PoolConfig = env
            .storage()
            .instance()
            .get(&DataKey::Config)
            .ok_or(Error::NotInitialized)?;
        config.admin.require_auth();
        config.paused = paused;
        env.storage().instance().set(&DataKey::Config, &config);
        bump_instance(&env);
        Ok(())
    }

    /// Sweep accumulated 20% protocol fee reserve to treasury without touching LP, trader, or prediction funds.
    pub fn sweep_fee_reserve(env: Env, to: Address) -> Result<i128, Error> {
        let config: PoolConfig = env
            .storage()
            .instance()
            .get(&DataKey::Config)
            .ok_or(Error::NotInitialized)?;
        config.admin.require_auth();
        let mut state: PoolState = env
            .storage()
            .instance()
            .get(&DataKey::State)
            .ok_or(Error::NotInitialized)?;
        let amount = state.fee_reserve_xlm;
        if amount <= 0 {
            return Err(Error::NothingToClaim);
        }
        state.fee_reserve_xlm = 0;
        env.storage().instance().set(&DataKey::State, &state);
        let token = TokenClient::new(&env, &config.token);
        token.transfer(&env.current_contract_address(), &MuxedAddress::from(&to), &amount);
        bump_instance(&env);
        Ok(amount)
    }

    // -------------------------------------------------------------------------
    // 5. VIEWS, LIVE ORACLE QUOTE & FLASH-WICK STRESS REPLAY
    // -------------------------------------------------------------------------

    pub fn get_state(env: Env) -> Result<PoolState, Error> {
        env.storage()
            .instance()
            .get(&DataKey::State)
            .ok_or(Error::NotInitialized)
    }

    pub fn get_config(env: Env) -> Result<PoolConfig, Error> {
        env.storage()
            .instance()
            .get(&DataKey::Config)
            .ok_or(Error::NotInitialized)
    }

    pub fn get_bucket(env: Env, bucket_id: u32) -> Result<LeverageBucket, Error> {
        env.storage()
            .persistent()
            .get(&DataKey::Bucket(bucket_id))
            .ok_or(Error::TokenNotFound)
    }

    pub fn get_prediction(env: Env, market_id: u32) -> Result<PredictionMarket, Error> {
        env.storage()
            .persistent()
            .get(&DataKey::Prediction(market_id))
            .ok_or(Error::PredictionNotFound)
    }

    pub fn get_lp_shares(env: Env, owner: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&DataKey::LpShares(owner))
            .unwrap_or(0)
    }

    pub fn get_bucket_shares(env: Env, bucket_id: u32, owner: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&DataKey::BucketShares(bucket_id, owner))
            .unwrap_or(0)
    }

    pub fn get_pq_vault(env: Env, owner: Address) -> Option<PqVaultLock> {
        env.storage().persistent().get(&DataKey::PqVault(owner))
    }

    pub fn get_mux_lp_total(env: Env, mux_id: u64) -> i128 {
        env.storage()
            .persistent()
            .get(&DataKey::MuxLpTotal(mux_id))
            .unwrap_or(0)
    }

    pub fn get_live_quote(env: Env, asset: Symbol) -> Result<OracleQuote, Error> {
        let config: PoolConfig = env
            .storage()
            .instance()
            .get(&DataKey::Config)
            .ok_or(Error::NotInitialized)?;
        fetch_guarded_price(&env, &config, &asset)
    }

    /// Verify 0-stroop conservation invariant live on-chain.
    pub fn check_conservation(env: Env) -> Result<bool, Error> {
        let config: PoolConfig = env
            .storage()
            .instance()
            .get(&DataKey::Config)
            .ok_or(Error::NotInitialized)?;
        let state: PoolState = env
            .storage()
            .instance()
            .get(&DataKey::State)
            .ok_or(Error::NotInitialized)?;
        let token = TokenClient::new(&env, &config.token);
        let actual = token.balance(&env.current_contract_address());
        let accounted = state
            .lp_xlm
            .saturating_add(state.total_bucket_xlm)
            .saturating_add(state.total_prediction_xlm)
            .saturating_add(state.fee_reserve_xlm)
            .saturating_add(state.total_bonds_xlm);
        Ok(actual >= accounted)
    }

    /// Deterministic on-chain stress comparison: Classic 5x Perp vs WICKLESS 3x on a flash wick.
    pub fn simulate_wick_stress(
        _env: Env,
        start_price_e7: i128,
        crash_bps: i128,
    ) -> StressReplayResult {
        let crash_price = start_price_e7
            .saturating_mul(BPS_DENOM.saturating_sub(crash_bps))
            / BPS_DENOM;
        // 1-second flash wick clamped by our 500 bps/s slew guard!
        let (safe_wick_price, _) = clamp_wick_price(crash_price, start_price_e7, start_price_e7, 1);
        let classic_loss = crash_bps.saturating_mul(5);
        let classic_liq = classic_loss >= 8_000; // liquidated at >=80% margin loss (-16% or -15% w/ maint)
        let delta = compute_bucket_pnl_delta(
            BPS_DENOM,
            3,
            false,
            start_price_e7,
            safe_wick_price,
            BPS_DENOM * 10,
        );
        StressReplayResult {
            start_price_e7,
            crash_price_e7: crash_price,
            classic_5x_pnl_bps: if classic_liq { -BPS_DENOM } else { -classic_loss },
            classic_5x_liquidated: classic_liq,
            wickless_3x_nav_bps: BPS_DENOM.saturating_add(delta),
            wickless_liquidated: false,
        }
    }

    /// Test-only helper (strictly guarded by `use_live_oracles == false`).
    pub fn set_test_price(
        env: Env,
        asset: Symbol,
        median_price_e7: i128,
        spread_bps: i128,
        sources_used: u32,
        latest_ts: u64,
    ) -> Result<(), Error> {
        let config: PoolConfig = env
            .storage()
            .instance()
            .get(&DataKey::Config)
            .ok_or(Error::NotInitialized)?;
        if config.oracles.use_live_oracles {
            return Err(Error::Unauthorized);
        }
        config.admin.require_auth();
        set_persistent(
            &env,
            &DataKey::TestPrice(asset),
            &OracleQuote {
                median_price_e7,
                spread_bps,
                sources_used,
                latest_ts,
            },
        );
        bump_instance(&env);
        Ok(())
    }
}
