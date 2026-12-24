use soroban_sdk::{
    token::TokenClient, xdr::ToXdr, Address, Bytes, BytesN, Env, MuxedAddress, String, Symbol, Vec,
};

use crate::types::{
    bump_instance, set_persistent, DataKey, Error, OracleQuote, PoolConfig, PoolState,
    PredictionKind, PredictionMarket, BPS_DENOM, PQ_DISPUTE_CONTEXT, REFUND_GRACE_SEC,
};

pub const PREDICTION_FEE_BPS: i128 = 100; // 1.0% fee (80% -> Earn Pool LPs, 20% -> fee reserve)

pub fn create_prediction_inner(
    env: &Env,
    creator: Address,
    title: String,
    kind: PredictionKind,
    asset: Symbol,
    thresholds_e7: Vec<i128>,
    outcome_count: u32,
    expiry_ts: u64,
) -> Result<u32, Error> {
    creator.require_auth();

    let config: PoolConfig = env
        .storage()
        .instance()
        .get(&DataKey::Config)
        .ok_or(Error::NotInitialized)?;
    if config.paused {
        return Err(Error::Paused);
    }

    let now = env.ledger().timestamp();
    if expiry_ts <= now {
        return Err(Error::PredictionClosed);
    }
    if !(2..=8).contains(&outcome_count) {
        return Err(Error::InvalidOutcomeCount);
    }

    match kind {
        PredictionKind::PriceBinary => {
            if outcome_count != 2 || thresholds_e7.len() != 1 {
                return Err(Error::InvalidOutcomeCount);
            }
            if thresholds_e7.get(0).unwrap_or(0) <= 0 {
                return Err(Error::InvalidAmount);
            }
        }
        PredictionKind::PriceRange => {
            if thresholds_e7.len() != outcome_count - 1 {
                return Err(Error::InvalidOutcomeCount);
            }
            if thresholds_e7.get(0).unwrap_or(0) <= 0 {
                return Err(Error::InvalidAmount);
            }
            for i in 1..thresholds_e7.len() {
                if thresholds_e7.get(i).unwrap_or(0) <= thresholds_e7.get(i - 1).unwrap_or(0) {
                    return Err(Error::InvalidAmount);
                }
            }
        }
        PredictionKind::EventOptimistic => {
            if !thresholds_e7.is_empty() {
                return Err(Error::InvalidAmount);
            }
        }
    }

    let mut state: PoolState = env
        .storage()
        .instance()
        .get(&DataKey::State)
        .ok_or(Error::NotInitialized)?;
    let market_id = state.next_prediction_id;
    state.next_prediction_id = state
        .next_prediction_id
        .checked_add(1)
        .ok_or(Error::InvalidAmount)?;

    let mut outcome_stakes = Vec::new(env);
    for _ in 0..outcome_count {
        outcome_stakes.push_back(0i128);
    }

    let market = PredictionMarket {
        id: market_id,
        title,
        kind,
        asset,
        thresholds_e7,
        outcome_count,
        expiry_ts,
        outcome_stakes,
        total_staked_xlm: 0,
        fee_xlm: 0,
        resolved: false,
        cancelled: false,
        winning_outcome: 0,
        resolved_price_e7: 0,
        proposal_active: false,
        proposed_outcome: 0,
        proposer: creator.clone(),
        proposer_bond: 0,
        proposal_ts: 0,
        disputed: false,
        challenger: creator,
        challenger_bond: 0,
    };

    env.storage().instance().set(&DataKey::State, &state);
    set_persistent(env, &DataKey::Prediction(market_id), &market);
    bump_instance(env);

    Ok(market_id)
}

pub fn bet_prediction_inner(
    env: &Env,
    bettor: Address,
    market_id: u32,
    outcome: u32,
    amount: i128,
) -> Result<i128, Error> {
    bettor.require_auth();
    if amount <= 0 {
        return Err(Error::InvalidAmount);
    }

    let config: PoolConfig = env
        .storage()
        .instance()
        .get(&DataKey::Config)
        .ok_or(Error::NotInitialized)?;
    if config.paused {
        return Err(Error::Paused);
    }

    let mut market: PredictionMarket = env
        .storage()
        .persistent()
        .get(&DataKey::Prediction(market_id))
        .ok_or(Error::PredictionNotFound)?;

    if market.resolved || market.cancelled || env.ledger().timestamp() >= market.expiry_ts {
        return Err(Error::PredictionClosed);
    }
    if outcome >= market.outcome_count {
        return Err(Error::InvalidOutcomeCount);
    }

    // Transfer stake from bettor into shared contract vault
    let token = TokenClient::new(env, &config.token);
    token.transfer(
        &bettor,
        &MuxedAddress::from(&env.current_contract_address()),
        &amount,
    );

    // 1% fee: 80% directly boosts Earn Pool LPs, 20% to fee reserve
    let fee = amount.saturating_mul(PREDICTION_FEE_BPS) / BPS_DENOM;
    let lp_fee = fee.saturating_mul(80) / 100;
    let reserve_fee = fee.saturating_sub(lp_fee);
    let net_stake = amount.saturating_sub(fee);
    if net_stake <= 0 {
        return Err(Error::InvalidAmount);
    }

    let prev_outcome = market.outcome_stakes.get(outcome).unwrap_or(0);
    market
        .outcome_stakes
        .set(outcome, prev_outcome.saturating_add(net_stake));
    market.total_staked_xlm = market.total_staked_xlm.saturating_add(net_stake);
    market.fee_xlm = market.fee_xlm.saturating_add(fee);

    let bet_key = DataKey::PredictionBet(market_id, bettor, outcome);
    let prev_user_stake: i128 = env.storage().persistent().get(&bet_key).unwrap_or(0);
    set_persistent(env, &bet_key, &(prev_user_stake.saturating_add(net_stake)));

    let mut state: PoolState = env
        .storage()
        .instance()
        .get(&DataKey::State)
        .ok_or(Error::NotInitialized)?;
    state.lp_xlm = state.lp_xlm.saturating_add(lp_fee);
    state.fee_reserve_xlm = state.fee_reserve_xlm.saturating_add(reserve_fee);
    state.total_prediction_xlm = state.total_prediction_xlm.saturating_add(net_stake);

    env.storage().instance().set(&DataKey::State, &state);
    set_persistent(env, &DataKey::Prediction(market_id), &market);
    bump_instance(env);

    Ok(net_stake)
}

pub fn resolve_price_prediction_inner(
    env: &Env,
    market_id: u32,
    quote: OracleQuote,
) -> Result<u32, Error> {
    let mut market: PredictionMarket = env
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

    let winning = match market.kind {
        PredictionKind::PriceBinary => {
            let strike = market.thresholds_e7.get(0).ok_or(Error::InvalidOutcomeCount)?;
            if quote.median_price_e7 >= strike {
                0u32
            } else {
                1u32
            }
        }
        PredictionKind::PriceRange => {
            let mut bucket = market.outcome_count - 1;
            for i in 0..market.thresholds_e7.len() {
                if quote.median_price_e7 < market.thresholds_e7.get(i).unwrap_or(0) {
                    bucket = i;
                    break;
                }
            }
            bucket
        }
        PredictionKind::EventOptimistic => return Err(Error::InvalidOutcomeCount),
    };

    market.resolved = true;
    market.winning_outcome = winning;
    market.resolved_price_e7 = quote.median_price_e7;
    set_persistent(env, &DataKey::Prediction(market_id), &market);
    bump_instance(env);

    Ok(winning)
}

pub fn propose_event_outcome_inner(
    env: &Env,
    proposer: Address,
    market_id: u32,
    outcome: u32,
) -> Result<(), Error> {
    proposer.require_auth();

    let config: PoolConfig = env
        .storage()
        .instance()
        .get(&DataKey::Config)
        .ok_or(Error::NotInitialized)?;
    let mut market: PredictionMarket = env
        .storage()
        .persistent()
        .get(&DataKey::Prediction(market_id))
        .ok_or(Error::PredictionNotFound)?;

    if market.kind != PredictionKind::EventOptimistic {
        return Err(Error::InvalidOutcomeCount);
    }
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
    if market.proposal_active {
        return Err(Error::ProposalAlreadyExists);
    }
    if outcome >= market.outcome_count {
        return Err(Error::InvalidOutcomeCount);
    }

    let bond = config.bond_amount;
    let token = TokenClient::new(env, &config.token);
    token.transfer(
        &proposer,
        &MuxedAddress::from(&env.current_contract_address()),
        &bond,
    );

    market.proposal_active = true;
    market.proposed_outcome = outcome;
    market.proposer = proposer;
    market.proposer_bond = bond;
    market.proposal_ts = env.ledger().timestamp();

    let mut state: PoolState = env
        .storage()
        .instance()
        .get(&DataKey::State)
        .ok_or(Error::NotInitialized)?;
    state.total_bonds_xlm = state.total_bonds_xlm.saturating_add(bond);

    env.storage().instance().set(&DataKey::State, &state);
    set_persistent(env, &DataKey::Prediction(market_id), &market);
    bump_instance(env);

    Ok(())
}

pub fn finalize_event_outcome_inner(env: &Env, market_id: u32) -> Result<u32, Error> {
    let config: PoolConfig = env
        .storage()
        .instance()
        .get(&DataKey::Config)
        .ok_or(Error::NotInitialized)?;
    let mut market: PredictionMarket = env
        .storage()
        .persistent()
        .get(&DataKey::Prediction(market_id))
        .ok_or(Error::PredictionNotFound)?;

    if !market.proposal_active {
        return Err(Error::NoActiveProposal);
    }
    if market.cancelled {
        return Err(Error::PredictionClosed);
    }
    if market.disputed || market.resolved {
        return Err(Error::PredictionAlreadyResolved);
    }
    if env.ledger().timestamp() < market.proposal_ts.saturating_add(config.challenge_window_sec) {
        return Err(Error::ChallengeWindowActive);
    }

    let bond = market.proposer_bond;
    let token = TokenClient::new(env, &config.token);
    token.transfer(
        &env.current_contract_address(),
        &MuxedAddress::from(&market.proposer),
        &bond,
    );

    market.resolved = true;
    market.winning_outcome = market.proposed_outcome;
    market.proposer_bond = 0;

    let mut state: PoolState = env
        .storage()
        .instance()
        .get(&DataKey::State)
        .ok_or(Error::NotInitialized)?;
    state.total_bonds_xlm = state.total_bonds_xlm.saturating_sub(bond);

    env.storage().instance().set(&DataKey::State, &state);
    set_persistent(env, &DataKey::Prediction(market_id), &market);
    bump_instance(env);

    Ok(market.winning_outcome)
}

pub fn challenge_event_outcome_inner(
    env: &Env,
    challenger: Address,
    market_id: u32,
) -> Result<(), Error> {
    challenger.require_auth();

    let config: PoolConfig = env
        .storage()
        .instance()
        .get(&DataKey::Config)
        .ok_or(Error::NotInitialized)?;
    let mut market: PredictionMarket = env
        .storage()
        .persistent()
        .get(&DataKey::Prediction(market_id))
        .ok_or(Error::PredictionNotFound)?;

    if !market.proposal_active {
        return Err(Error::NoActiveProposal);
    }
    if market.cancelled {
        return Err(Error::PredictionClosed);
    }
    if market.disputed || market.resolved {
        return Err(Error::PredictionAlreadyResolved);
    }
    if challenger == market.proposer {
        return Err(Error::Unauthorized);
    }
    if env.ledger().timestamp() >= market.proposal_ts.saturating_add(config.challenge_window_sec) {
        return Err(Error::ChallengeWindowClosed);
    }

    let bond = market.proposer_bond;
    let token = TokenClient::new(env, &config.token);
    token.transfer(
        &challenger,
        &MuxedAddress::from(&env.current_contract_address()),
        &bond,
    );

    market.disputed = true;
    market.challenger = challenger;
    market.challenger_bond = bond;

    let mut state: PoolState = env
        .storage()
        .instance()
        .get(&DataKey::State)
        .ok_or(Error::NotInitialized)?;
    state.total_bonds_xlm = state.total_bonds_xlm.saturating_add(bond);

    env.storage().instance().set(&DataKey::State, &state);
    set_persistent(env, &DataKey::Prediction(market_id), &market);
    bump_instance(env);

    Ok(())
}

/// Post-Quantum ML-DSA-65 2-of-3 dispute resolution backstop (ONLY triggered if a bonded proposal
/// is challenged). Slashes the dishonest party's bond directly to the honest party.
pub fn resolve_dispute_pq_inner(
    env: &Env,
    market_id: u32,
    winning_outcome: u32,
    ref_idx_a: u32,
    sig_a: BytesN<3309>,
    ref_idx_b: u32,
    sig_b: BytesN<3309>,
) -> Result<Address, Error> {
    let config: PoolConfig = env
        .storage()
        .instance()
        .get(&DataKey::Config)
        .ok_or(Error::NotInitialized)?;
    let mut market: PredictionMarket = env
        .storage()
        .persistent()
        .get(&DataKey::Prediction(market_id))
        .ok_or(Error::PredictionNotFound)?;

    if !market.disputed {
        return Err(Error::PredictionNotDisputed);
    }
    if market.cancelled {
        return Err(Error::PredictionClosed);
    }
    if market.resolved {
        return Err(Error::PredictionAlreadyResolved);
    }
    if winning_outcome >= market.outcome_count {
        return Err(Error::InvalidOutcomeCount);
    }
    if ref_idx_a == ref_idx_b {
        return Err(Error::DuplicateReferee);
    }

    let pk_a = config
        .pq_referees
        .get(ref_idx_a)
        .ok_or(Error::InvalidPostQuantumSig)?;
    let pk_b = config
        .pq_referees
        .get(ref_idx_b)
        .ok_or(Error::InvalidPostQuantumSig)?;

    // Canonical domain-separated message: contract_id_xdr || market_id_be || winning_outcome_be
    let mut msg = env.current_contract_address().to_xdr(env);
    msg.append(&Bytes::from_slice(env, &market_id.to_be_bytes()));
    msg.append(&Bytes::from_slice(env, &winning_outcome.to_be_bytes()));
    let ctx = Bytes::from_slice(env, PQ_DISPUTE_CONTEXT);

    // Native Protocol 30 NIST FIPS 204 ML-DSA-65 verification
    env.crypto().ml_dsa_65_verify(&pk_a, &msg, &sig_a, &ctx);
    env.crypto().ml_dsa_65_verify(&pk_b, &msg, &sig_b, &ctx);

    let total_bonds = market.proposer_bond.saturating_add(market.challenger_bond);
    let bond_winner = if winning_outcome == market.proposed_outcome {
        market.proposer.clone()
    } else {
        market.challenger.clone()
    };

    let token = TokenClient::new(env, &config.token);
    token.transfer(
        &env.current_contract_address(),
        &MuxedAddress::from(&bond_winner),
        &total_bonds,
    );

    market.resolved = true;
    market.winning_outcome = winning_outcome;
    market.proposer_bond = 0;
    market.challenger_bond = 0;

    let mut state: PoolState = env
        .storage()
        .instance()
        .get(&DataKey::State)
        .ok_or(Error::NotInitialized)?;
    state.total_bonds_xlm = state.total_bonds_xlm.saturating_sub(total_bonds);

    env.storage().instance().set(&DataKey::State, &state);
    set_persistent(env, &DataKey::Prediction(market_id), &market);
    bump_instance(env);

    Ok(bond_winner)
}

pub fn claim_prediction_inner(
    env: &Env,
    bettor: Address,
    market_id: u32,
) -> Result<i128, Error> {
    bettor.require_auth();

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

    if market.cancelled {
        return Err(Error::PredictionClosed);
    }
    if !market.resolved {
        return Err(Error::PredictionNotResolved);
    }

    let claimed_key = DataKey::PredictionClaimed(market_id, bettor.clone());
    if env.storage().persistent().get(&claimed_key).unwrap_or(false) {
        return Err(Error::NothingToClaim);
    }

    let winning_pool = market.outcome_stakes.get(market.winning_outcome).unwrap_or(0);
    let payout = if winning_pool > 0 {
        let user_win_stake: i128 = env
            .storage()
            .persistent()
            .get(&DataKey::PredictionBet(
                market_id,
                bettor.clone(),
                market.winning_outcome,
            ))
            .unwrap_or(0);
        if user_win_stake <= 0 {
            return Err(Error::NothingToClaim);
        }
        user_win_stake
            .saturating_mul(market.total_staked_xlm)
            / winning_pool
    } else {
        // Zero winners -> refund everyone's net stake so XLM is never trapped
        let mut refund = 0i128;
        for o in 0..market.outcome_count {
            let s: i128 = env
                .storage()
                .persistent()
                .get(&DataKey::PredictionBet(market_id, bettor.clone(), o))
                .unwrap_or(0);
            refund = refund.saturating_add(s);
        }
        if refund <= 0 {
            return Err(Error::NothingToClaim);
        }
        refund
    };

    set_persistent(env, &claimed_key, &true);

    let mut state: PoolState = env
        .storage()
        .instance()
        .get(&DataKey::State)
        .ok_or(Error::NotInitialized)?;
    let actual_payout = payout.min(market.total_staked_xlm).min(state.total_prediction_xlm);
    state.total_prediction_xlm = state.total_prediction_xlm.saturating_sub(actual_payout);

    let token = TokenClient::new(env, &config.token);
    token.transfer(
        &env.current_contract_address(),
        &MuxedAddress::from(&bettor),
        &actual_payout,
    );

    env.storage().instance().set(&DataKey::State, &state);
    bump_instance(env);

    Ok(actual_payout)
}

pub fn refund_unresolved_inner(
    env: &Env,
    bettor: Address,
    market_id: u32,
) -> Result<i128, Error> {
    bettor.require_auth();

    let config: PoolConfig = env
        .storage()
        .instance()
        .get(&DataKey::Config)
        .ok_or(Error::NotInitialized)?;
    let mut market: PredictionMarket = env
        .storage()
        .persistent()
        .get(&DataKey::Prediction(market_id))
        .ok_or(Error::PredictionNotFound)?;

    if market.resolved {
        return Err(Error::RefundNotReady);
    }
    let now = env.ledger().timestamp();
    let dispute_timed_out =
        market.disputed && now >= market.proposal_ts.saturating_add(REFUND_GRACE_SEC);
    let unresolved_timed_out =
        !market.proposal_active && now >= market.expiry_ts.saturating_add(REFUND_GRACE_SEC);
    if !market.cancelled && !unresolved_timed_out && !dispute_timed_out {
        return Err(Error::RefundNotReady);
    }

    let claimed_key = DataKey::PredictionClaimed(market_id, bettor.clone());
    if env.storage().persistent().get(&claimed_key).unwrap_or(false) {
        return Err(Error::NothingToClaim);
    }

    let mut refund = 0i128;
    for o in 0..market.outcome_count {
        let s: i128 = env
            .storage()
            .persistent()
            .get(&DataKey::PredictionBet(market_id, bettor.clone(), o))
            .unwrap_or(0);
        if s > 0 {
            let prev_pool = market.outcome_stakes.get(o).unwrap_or(0);
            market.outcome_stakes.set(o, prev_pool.saturating_sub(s));
            refund = refund.saturating_add(s);
        }
    }
    if refund <= 0 {
        return Err(Error::NothingToClaim);
    }

    set_persistent(env, &claimed_key, &true);

    let mut state: PoolState = env
        .storage()
        .instance()
        .get(&DataKey::State)
        .ok_or(Error::NotInitialized)?;
    let token = TokenClient::new(env, &config.token);

    // If a disputed event timed out without referee resolution, safely return both bonds once
    if dispute_timed_out {
        if market.proposer_bond > 0 {
            let pb = market.proposer_bond;
            market.proposer_bond = 0;
            state.total_bonds_xlm = state.total_bonds_xlm.saturating_sub(pb);
            token.transfer(
                &env.current_contract_address(),
                &MuxedAddress::from(&market.proposer),
                &pb,
            );
        }
        if market.challenger_bond > 0 {
            let cb = market.challenger_bond;
            market.challenger_bond = 0;
            state.total_bonds_xlm = state.total_bonds_xlm.saturating_sub(cb);
            token.transfer(
                &env.current_contract_address(),
                &MuxedAddress::from(&market.challenger),
                &cb,
            );
        }
    }

    let actual = refund.min(market.total_staked_xlm).min(state.total_prediction_xlm);
    market.cancelled = true;
    market.total_staked_xlm = market.total_staked_xlm.saturating_sub(actual);
    state.total_prediction_xlm = state.total_prediction_xlm.saturating_sub(actual);

    token.transfer(
        &env.current_contract_address(),
        &MuxedAddress::from(&bettor),
        &actual,
    );

    set_persistent(env, &DataKey::Prediction(market_id), &market);
    env.storage().instance().set(&DataKey::State, &state);
    bump_instance(env);

    Ok(actual)
}
