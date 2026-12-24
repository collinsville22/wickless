use soroban_sdk::{contractclient, contracttype, Address, Env, Symbol, Vec, U256};

use crate::math::compute_median_and_spread;
use crate::types::{DataKey, Error, OracleQuote, PoolConfig};

/// Standard SEP-40 Oracle Asset enum (Reflector CEX, Pulse, and FX on Testnet/Mainnet).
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

#[allow(dead_code)]
#[contractclient(name = "Sep40OracleClient")]
pub trait Sep40Oracle {
    fn decimals(env: Env) -> u32;
    fn lastprice(env: Env, asset: Sep40Asset) -> Option<Sep40PriceData>;
}

/// Verified RedStone single-feed ABI on Stellar Testnet (BTC / ETH feeds).
#[allow(dead_code)]
#[contractclient(name = "RedStoneFeedClient")]
pub trait RedStoneFeed {
    fn decimals(env: Env) -> u64;
    fn read_price_and_timestamp(env: Env) -> (U256, u64);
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

fn u256_to_i128(val: &U256) -> Option<i128> {
    let bytes = val.to_be_bytes();
    // Upper 16 bytes must be 0 so value fits cleanly in u128/i128
    for i in 0..16u32 {
        if bytes.get(i).unwrap_or(1) != 0 {
            return None;
        }
    }
    let mut low = [0u8; 16];
    for i in 0..16usize {
        low[i] = bytes.get((16 + i) as u32).unwrap_or(0);
    }
    let u = u128::from_be_bytes(low);
    if u > i128::MAX as u128 {
        return None;
    }
    Some(u as i128)
}

fn try_read_sep40(
    env: &Env,
    oracle_id: &Address,
    asset: &Sep40Asset,
    now: u64,
    max_stale_sec: u64,
    saw_stale: &mut bool,
) -> Option<(i128, u64)> {
    let client = Sep40OracleClient::new(env, oracle_id);
    let dec = client.try_decimals().ok()?.ok()?;
    let data = client.try_lastprice(asset).ok()?.ok()??;
    if data.price <= 0 {
        return None;
    }
    if now > data.timestamp && now.saturating_sub(data.timestamp) > max_stale_sec {
        *saw_stale = true;
        return None;
    }
    let p_e7 = normalize_to_e7(data.price, dec);
    if p_e7 <= 0 {
        return None;
    }
    Some((p_e7, data.timestamp))
}

fn try_read_redstone(
    env: &Env,
    feed_id: &Address,
    now: u64,
    max_stale_sec: u64,
    saw_stale: &mut bool,
) -> Option<(i128, u64)> {
    let client = RedStoneFeedClient::new(env, feed_id);
    let dec = client.try_decimals().ok()?.ok()? as u32;
    let (raw_price, raw_ts) = client.try_read_price_and_timestamp().ok()?.ok()?;
    let price_i128 = u256_to_i128(&raw_price)?;
    if price_i128 <= 0 {
        return None;
    }
    // RedStone timestamps are in milliseconds (> 1e12); normalize to seconds
    let ts_sec = if raw_ts > 1_000_000_000_000 {
        raw_ts / 1_000
    } else {
        raw_ts
    };
    if now > ts_sec && now.saturating_sub(ts_sec) > max_stale_sec {
        *saw_stale = true;
        return None;
    }
    let p_e7 = normalize_to_e7(price_i128, dec);
    if p_e7 <= 0 {
        return None;
    }
    Some((p_e7, ts_sec))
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
    let mut saw_stale = false;
    let sep_other = Sep40Asset::Other(asset.clone());

    // Source 1: Reflector External CEX (BTC, ETH, XLM, SOL, etc.)
    if let Some((p, ts)) = try_read_sep40(
        env,
        &config.oracles.reflector_cex,
        &sep_other,
        now,
        config.max_stale_sec,
        &mut saw_stale,
    ) {
        prices.push_back(p);
        if ts > latest_ts {
            latest_ts = ts;
        }
    }

    // Source 2: RedStone Independent Feed (BTC & ETH live on Testnet; wider heartbeat tolerance)
    let redstone_stale = config.max_stale_sec.max(14_400);
    if *asset == Symbol::new(env, "BTC") {
        if let Some((p, ts)) = try_read_redstone(
            env,
            &config.oracles.redstone_btc,
            now,
            redstone_stale,
            &mut saw_stale,
        ) {
            prices.push_back(p);
            if ts > latest_ts {
                latest_ts = ts;
            }
        }
    } else if *asset == Symbol::new(env, "ETH") {
        if let Some((p, ts)) = try_read_redstone(
            env,
            &config.oracles.redstone_eth,
            now,
            redstone_stale,
            &mut saw_stale,
        ) {
            prices.push_back(p);
            if ts > latest_ts {
                latest_ts = ts;
            }
        }
    }

    // Source 3: Reflector FX (XAU, EUR, GBP, etc.) — only query if CEX/RedStone returned no feed
    if prices.is_empty() {
        if let Some((p, ts)) = try_read_sep40(
            env,
            &config.oracles.reflector_fx,
            &sep_other,
            now,
            config.max_stale_sec,
            &mut saw_stale,
        ) {
            prices.push_back(p);
            if ts > latest_ts {
                latest_ts = ts;
            }
        }
    }

    if prices.is_empty() {
        if saw_stale {
            return Err(Error::OracleStale);
        }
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
