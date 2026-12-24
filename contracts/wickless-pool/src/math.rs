use soroban_sdk::Vec;

use crate::types::{Error, BPS_DENOM, VIRTUAL_ASSETS, VIRTUAL_SHARES};

/// Asymmetric Depth EMA:
/// Fast-Down (alpha = 1.0, instant 1-ledger drop) / Slow-Up (1,800s EMA rise).
/// Prevents flash-LP spoofing of exposure caps.
pub fn update_asymmetric_depth_ema(prev_ema: i128, current_depth: i128, dt_sec: u64) -> i128 {
    if prev_ema <= 0 || current_depth <= prev_ema {
        return current_depth.max(0);
    }
    let dt = (dt_sec as i128).clamp(0, 1_800);
    let diff = current_depth.saturating_sub(prev_ema);
    prev_ema.saturating_add(diff.saturating_mul(dt) / 1_800)
}

/// ERC-4626 inflation-safe mint shares with virtual offset.
pub fn compute_mint_shares(deposit_assets: i128, total_shares: i128, total_assets: i128) -> i128 {
    if deposit_assets <= 0 {
        return 0;
    }
    let num = deposit_assets.saturating_mul(total_shares.saturating_add(VIRTUAL_SHARES));
    let den = total_assets.saturating_add(VIRTUAL_ASSETS);
    num / den
}

/// ERC-4626 inflation-safe redeem assets with virtual offset and exact full-exit dust clearing.
pub fn compute_redeem_assets(burn_shares: i128, total_shares: i128, total_assets: i128) -> i128 {
    if burn_shares <= 0 || total_shares <= 0 || total_assets <= 0 {
        return 0;
    }
    if burn_shares >= total_shares {
        return total_assets;
    }
    let num = burn_shares.saturating_mul(total_assets.saturating_add(VIRTUAL_ASSETS));
    let den = total_shares.saturating_add(VIRTUAL_SHARES);
    (num / den).min(total_assets)
}

/// Compute median and max-min spread in basis points across available live oracle prices.
/// Reverts with OracleUnavailable (0 valid feeds) or OracleDivergence (> max_spread_bps when >=2 feeds).
pub fn compute_median_and_spread(
    prices: &Vec<i128>,
    max_spread_bps: i128,
) -> Result<(i128, i128), Error> {
    let n = prices.len();
    if n == 0 {
        return Err(Error::OracleUnavailable);
    }

    // Small fixed stack sort (max 5 feeds)
    let mut buf = [0i128; 5];
    let count = (n as usize).min(5);
    for i in 0..count {
        let p = prices.get(i as u32).unwrap_or(0);
        if p <= 0 {
            return Err(Error::OracleUnavailable);
        }
        buf[i] = p;
    }
    for i in 0..count {
        for j in (i + 1)..count {
            if buf[j] < buf[i] {
                buf.swap(i, j);
            }
        }
    }

    let min_p = buf[0];
    let max_p = buf[count - 1];
    let median = if count % 2 == 1 {
        buf[count / 2]
    } else {
        buf[count / 2 - 1]
            .saturating_add(buf[count / 2])
            / 2
    };

    if median <= 0 {
        return Err(Error::OracleUnavailable);
    }

    let spread_bps = max_p
        .saturating_sub(min_p)
        .saturating_mul(BPS_DENOM)
        / median;

    if count >= 2 && spread_bps > max_spread_bps {
        return Err(Error::OracleDivergence);
    }

    Ok((median, spread_bps))
}

/// Anti-Wick Mark Slew & Twist Clamp:
/// 1. Same-ledger guard: dt_sec == 0 returns (prev_price, ema_price) unchanged.
/// 2. Micro-step slew cap: +/- 500 bps/sec (clamped to [1, 5] sec => max +/- 25% per step,
///    preserving |3x * 25%| = 75% < 99% floor so opposite long/short buckets stay symmetric).
/// 3. 300s EMA twist guard: +/- 25% max single-update deviation from EMA.
pub fn clamp_wick_price(
    raw_median: i128,
    prev_price: i128,
    ema_price: i128,
    dt_sec: u64,
) -> (i128, i128) {
    if prev_price <= 0 || ema_price <= 0 {
        return (raw_median, raw_median);
    }
    if dt_sec == 0 {
        return (prev_price, ema_price);
    }

    // Step 1: dt-scaled micro-step slew cap (5% per second, max 5s = 25%)
    let dt_eff = (dt_sec as i128).clamp(1, 5);
    let max_step = prev_price.saturating_mul(500 * dt_eff) / BPS_DENOM;
    let slew_clamped = raw_median.clamp(
        prev_price.saturating_sub(max_step).max(1),
        prev_price.saturating_add(max_step),
    );

    // Step 2: +/- 25% twist clamp against 300s EMA
    let max_twist = ema_price.saturating_mul(2_500) / BPS_DENOM;
    let safe_price = slew_clamped.clamp(
        ema_price.saturating_sub(max_twist).max(1),
        ema_price.saturating_add(max_twist),
    );

    // Update 300s EMA
    let ema_dt = (dt_sec as i128).clamp(0, 300);
    let new_ema = ema_price
        .saturating_add(safe_price.saturating_sub(ema_price).saturating_mul(ema_dt) / 300)
        .max(1);

    (safe_price, new_ema)
}

/// Dynamic execution fee = base_fee_bps + spread_bps / 2 (kills oracle-latency front-running).
pub fn compute_exec_fee_bps(base_fee_bps: i128, spread_bps: i128) -> i128 {
    base_fee_bps.saturating_add(spread_bps / 2)
}

/// Additional anti-arbitrage lag fee when the slew/EMA guard clamps `safe_price` away from
/// `raw_median`, preventing deterministic catch-up arbitrage against Earn Pool LPs.
pub fn compute_lag_fee_bps(raw_median: i128, safe_price: i128, target_lev: i128) -> i128 {
    if raw_median <= 0 || safe_price <= 0 || raw_median == safe_price {
        return 0;
    }
    let gap = raw_median.saturating_sub(safe_price).abs();
    let lag_bps = gap
        .saturating_mul(target_lev.abs())
        .saturating_mul(BPS_DENOM)
        / safe_price;
    lag_bps.min(5_000)
}

/// Exact zero-drift leveraged bucket PnL delta (XLM transferred from LP pool -> bucket if >0,
/// or bucket -> LP pool if <0).
///
/// - For `is_coin_margined` (e.g., XLM3L settled in Native XLM):
///   Holding Native XLM already provides +1x USD exposure, so exact `target_lev` USD return is:
///   `delta_xlm = (target_lev - 1) * bucket_xlm * (p_now - p_last) / p_now`
/// - For linear pool-settled tokens (e.g., BTC3L, BTC2S):
///   `delta_xlm = target_lev * bucket_xlm * (p_now - p_last) / p_last`
///
/// Strictly floors `bucket_xlm` at >= 1% residual (zero liquidation / never divides by 0)
/// and strictly caps positive payout to `lp_xlm` (exact 0-stroop solvency).
pub fn compute_bucket_pnl_delta(
    bucket_xlm: i128,
    target_lev: i128,
    is_coin_margined: bool,
    p_last: i128,
    p_now: i128,
    lp_xlm: i128,
) -> i128 {
    if bucket_xlm <= 0 || p_last <= 0 || p_now <= 0 || p_now == p_last {
        return 0;
    }

    let raw_delta = if is_coin_margined {
        let eff_lev = target_lev.saturating_sub(1);
        bucket_xlm
            .saturating_mul(eff_lev)
            .saturating_mul(p_now.saturating_sub(p_last))
            / p_now
    } else {
        bucket_xlm
            .saturating_mul(target_lev)
            .saturating_mul(p_now.saturating_sub(p_last))
            / p_last
    };

    if raw_delta > 0 {
        // Never draw more than available LP pool liquidity
        raw_delta.min(lp_xlm.max(0))
    } else {
        // Keep >= 1% residual in bucket so share NAV never collapses to 0
        let min_residual = (bucket_xlm / 100).max(1);
        let max_loss = bucket_xlm.saturating_sub(min_residual);
        raw_delta.max(-max_loss)
    }
}
