use soroban_sdk::{contractclient, contracttype, Address, Env, Symbol, Vec};

use crate::math::compute_median_and_spread;
use crate::types::{DataKey, Error, OracleQuote, PoolConfig, PRICE_SCALE};

/// Standard SEP-40 Oracle Asset enum (used by Reflector CEX, Pulse, and FX contracts on Testnet/Mainnet).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Sep40Asset {
    Stellar(Address),
    Other(Symbol),
}

/// Standard SEP-40 PriceData returned by Reflector.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Sep40PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contractclient(name = "Sep40OracleClient")]
pub trait Sep40Oracle {
    fn decimals(env: Env) -> u32;
    fn lastprice(env: Env, asset: Sep40Asset) -> Option<Sep40PriceData>;
}

fn normalize_to_e7(price: i128, decimals: u32) -> i128 {
    if price <= 0 {
        return 0;
    }
    if decimals == 7 {
        price
    } else if decimals > 7 {
        let shift = decimals - 7;
        let div = 10i128.saturating_pow(shift);
        if div > 0 {
            price / div
        } else {
            0
        }
    } else {
        let shift = 7 - decimals;
        price.saturating_mul(10i128.saturating_pow(shift))
    }
}

fn try_read_sep40(
    env: &Env,
    oracle_id: &Address,
    asset: &Sep40Asset,
    now: u64,
    max_stale_sec: u64,
) -> Option<(i128, u64)> {
    let client = Sep40OracleClient::new(env, oracle_id);
    let dec = client.try_decimals().ok()?.ok()?;
    let data = client.try_lastprice(asset).ok()?.ok()??;
    if data.price <= 0 {
        return None;
    }
    if now > data.timestamp && now.saturating_sub(data.timestamp) > max_stale_sec {
        return None;
    }
    let p_e7 = normalize_to_e7(data.price, dec);
    if p_e7 <= 0 {
        return None;
    }
    Some((p_e7, data.timestamp))
}

/// Read live multi-oracle median price normalized to 1e7 USD scale.
/// Refuses stale prices (> max_stale_sec) and divergent feeds (> max_spread_bps).
/// In unit-test mode (`use_live_oracles == false`), reads deterministic test quotes from storage.
pub fn fetch_guarded_price(
    env: &Env,
    config: &PoolConfig,
    asset: &Symbol,
) -> Result<OracleQuote, Error> {
    let now = env.ledger().timestamp();

    if !config.oracles.use_live_oracles {
        let q: OracleQuote = env
            .storage()
            .persistent()
            .get(&DataKey::TestPrice(asset.clone()))
            .ok_or(Error::OracleUnavailable)?;
        if now > q.latest_ts && now.saturating_sub(q.latest_ts) > config.max_stale_sec {
            return Err(Error::OracleStale);
        }
        if q.spread_bps > config.max_spread_bps {
            return Err(Error::OracleDivergence);
        }
        if q.median_price_e7 <= 0 {
            return Err(Error::OracleUnavailable);
        }
        return Ok(q);
    }

    let mut prices = Vec::new(env);
    let mut latest_ts = 0u64;
    let sep_other = Sep40Asset::Other(asset.clone());

    // Source 1: Reflector External CEX (BTC, ETH, XLM, SOL, etc.)
    if let Some((p, ts)) = try_read_sep40(
        env,
        &config.oracles.reflector_cex,
        &sep_other,
        now,
        config.max_stale_sec,
    ) {
        prices.push_back(p);
        if ts > latest_ts {
            latest_ts = ts;
        }
    }

    // Source 2: Reflector Stellar DEX Pulse (native XLM SAC or symbol)
    let pulse_asset = if *asset == Symbol::new(env, "XLM") {
        Sep40Asset::Stellar(config.token.clone())
    } else {
        sep_other.clone()
    };
    if let Some((p, ts)) = try_read_sep40(
        env,
        &config.oracles.reflector_pulse,
        &pulse_asset,
        now,
        config.max_stale_sec,
    ) {
        prices.push_back(p);
        if ts > latest_ts {
            latest_ts = ts;
        }
    }

    // Source 3: Reflector FX (EUR, GBP, etc.)
    if let Some((p, ts)) = try_read_sep40(
        env,
        &config.oracles.reflector_fx,
        &sep_other,
        now,
        config.max_stale_sec,
    ) {
        prices.push_back(p);
        if ts > latest_ts {
            latest_ts = ts;
        }
    }

    // Note: RedStone & Chainlink adapters will be wired in immediately after Day-1 live CLI probe confirms exact method signatures.
    let _ = PRICE_SCALE;

    if prices.is_empty() {
        return Err(Error::OracleUnavailable);
    }

    let (median, spread_bps) = compute_median_and_spread(&prices, config.max_spread_bps)?;
    Ok(OracleQuote {
        median_price_e7: median,
        spread_bps,
        sources_used: prices.len(),
        latest_ts,
    })
}
