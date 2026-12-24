// Exact BigInt mirrors of contracts/wickless-pool/src/math.rs & lib.rs
export const BPS_DENOM = 10_000n;
export const PRICE_SCALE = 10_000_000n;
export const VIRTUAL_SHARES = 1_000_000n;
export const VIRTUAL_ASSETS = 1_000_000n;
export const MAX_EXPOSURE_BPS = 8_000n;
export const MAX_SLEW_BPS_PER_SEC = 500n; // 5% per second max
export const MAX_SLEW_ABS_BPS = 2_000n; // 20% max jump in one update
export const EMA_HALF_LIFE_SEC = 300n;
export const GAS_BUFFER_STROOPS = 20_000_000n; // 2 XLM reserved for Testnet fees/base reserve

export function computeMintShares(depositAssets: bigint, totalShares: bigint, totalAssets: bigint): bigint {
  if (depositAssets <= 0n) return 0n;
  const num = depositAssets * (totalShares + VIRTUAL_SHARES);
  const den = totalAssets + VIRTUAL_ASSETS;
  return den > 0n ? num / den : 0n;
}

export function computeRedeemAssets(burnShares: bigint, totalShares: bigint, totalAssets: bigint): bigint {
  if (burnShares <= 0n) return 0n;
  const num = burnShares * (totalAssets + VIRTUAL_ASSETS);
  const den = totalShares + VIRTUAL_SHARES;
  return den > 0n ? num / den : 0n;
}

export function computeShareNavXlm(totalAssets: bigint, totalShares: bigint): number {
  const oneShare = computeRedeemAssets(10_000_000n, totalShares, totalAssets);
  return Number(oneShare) / 10_000_000;
}

export function computeExecFeeBps(baseFeeBps: bigint, spreadBps: bigint): bigint {
  return baseFeeBps + spreadBps / 2n;
}

export function bucketExposureXlm(bucketXlm: bigint, targetLev: bigint, isCoinMargined: boolean): bigint {
  const eff = isCoinMargined ? (targetLev - 1n < 0n ? -(targetLev - 1n) : targetLev - 1n) : targetLev < 0n ? -targetLev : targetLev;
  return bucketXlm * eff;
}

export function effectiveLeverageAbs(targetLev: bigint, isCoinMargined: boolean): bigint {
  const raw = isCoinMargined ? targetLev - 1n : targetLev;
  return raw < 0n ? -raw : raw;
}

export function clampWickPrice(
  rawMedian: bigint,
  prevPrice: bigint,
  emaPrice: bigint,
  dtSec: bigint
): { safePrice: bigint; newEma: bigint } {
  if (prevPrice <= 0n || rawMedian <= 0n) {
    return { safePrice: rawMedian, newEma: rawMedian };
  }
  const dt = dtSec > 0n ? dtSec : 1n;
  const maxMoveBps =
    dt * MAX_SLEW_BPS_PER_SEC < MAX_SLEW_ABS_BPS ? dt * MAX_SLEW_BPS_PER_SEC : MAX_SLEW_ABS_BPS;
  const maxDelta = (prevPrice * maxMoveBps) / BPS_DENOM;
  const lo = prevPrice > maxDelta ? prevPrice - maxDelta : 1n;
  const hi = prevPrice + maxDelta;
  const clamped = rawMedian < lo ? lo : rawMedian > hi ? hi : rawMedian;

  const baseEma = emaPrice > 0n ? emaPrice : prevPrice;
  const alphaBps = (dt * BPS_DENOM) / (EMA_HALF_LIFE_SEC + dt);
  const newEma = baseEma + ((clamped - baseEma) * alphaBps) / BPS_DENOM;
  return { safePrice: clamped, newEma };
}

export function computeBucketPnlDelta(
  bucketXlm: bigint,
  targetLev: bigint,
  isCoinMargined: boolean,
  pLast: bigint,
  pNow: bigint,
  lpXlm: bigint
): bigint {
  if (bucketXlm <= 0n || pLast <= 0n || pNow <= 0n || pLast === pNow) return 0n;

  const retBps = ((pNow - pLast) * BPS_DENOM) / pLast;
  const effLev = isCoinMargined ? targetLev - 1n : targetLev;
  let delta = (bucketXlm * effLev * retBps) / BPS_DENOM;

  if (delta < 0n) {
    const minResidual = (bucketXlm * 100n) / BPS_DENOM; // >=1% residual equity
    const maxLoss = bucketXlm > minResidual ? bucketXlm - minResidual : 0n;
    if (-delta > maxLoss) delta = -maxLoss;
  } else {
    const maxGain = (lpXlm * 5_000n) / BPS_DENOM;
    if (delta > maxGain) delta = maxGain;
  }
  return delta;
}

export function computeMaxWithdrawableLpXlm(
  userLpValueXlm: bigint,
  lpXlm: bigint,
  totalExposureXlm: bigint
): bigint {
  if (userLpValueXlm <= 0n || lpXlm <= 0n) return 0n;
  // Requirement: total_exposure_xlm * 10000 <= (lp_xlm - assets) * 8000
  const minRequiredLp = (totalExposureXlm * BPS_DENOM + MAX_EXPOSURE_BPS - 1n) / MAX_EXPOSURE_BPS;
  const poolSlack = lpXlm > minRequiredLp ? lpXlm - minRequiredLp : 0n;
  return userLpValueXlm < poolSlack ? userLpValueXlm : poolSlack;
}

export function computeMaxBuyOrderXlm(
  lpXlm: bigint,
  emaDepthXlm: bigint,
  totalExposureXlm: bigint,
  targetLev: bigint,
  isCoinMargined: boolean
): bigint {
  const effDepth = emaDepthXlm > 0n && emaDepthXlm < lpXlm ? emaDepthXlm : lpXlm;
  const maxTotalExp = (effDepth * MAX_EXPOSURE_BPS) / BPS_DENOM;
  if (maxTotalExp <= totalExposureXlm) return 0n;
  const headroom = maxTotalExp - totalExposureXlm;
  const effLev = effectiveLeverageAbs(targetLev, isCoinMargined);
  if (effLev <= 0n) return headroom;
  return headroom / effLev;
}
