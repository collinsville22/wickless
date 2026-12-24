// Exact BigInt mirrors of contracts/wickless-pool/src/math.rs & lib.rs
export const BPS_DENOM = 10_000n;
export const PRICE_SCALE = 10_000_000n;
export const VIRTUAL_SHARES = 1_000n;
export const VIRTUAL_ASSETS = 1_000n;
export const MAX_EXPOSURE_BPS = 8_000n;
export const MAX_SLEW_BPS_PER_SEC = 500n; // 5% per second max
export const MAX_SLEW_SEC = 5n; // max 5s => +/- 25% per single update
export const MAX_TWIST_BPS = 2_500n; // +/- 25% max deviation from 300s EMA
export const EMA_WINDOW_SEC = 300n;
export const GAS_BUFFER_STROOPS = 20_000_000n; // 2 XLM reserved for Testnet fees/base reserve

export function computeMintShares(depositAssets: bigint, totalShares: bigint, totalAssets: bigint): bigint {
  if (depositAssets <= 0n) return 0n;
  const num = depositAssets * (totalShares + VIRTUAL_SHARES);
  const den = totalAssets + VIRTUAL_ASSETS;
  return den > 0n ? num / den : 0n;
}

export function computeRedeemAssets(burnShares: bigint, totalShares: bigint, totalAssets: bigint): bigint {
  if (burnShares <= 0n || totalShares <= 0n || totalAssets <= 0n) return 0n;
  if (burnShares >= totalShares) return totalAssets;
  const num = burnShares * (totalAssets + VIRTUAL_ASSETS);
  const den = totalShares + VIRTUAL_SHARES;
  const raw = den > 0n ? num / den : 0n;
  return raw < totalAssets ? raw : totalAssets;
}

export function computeShareNavXlm(totalAssets: bigint, totalShares: bigint): number {
  const num = 10_000_000n * (totalAssets + VIRTUAL_ASSETS);
  const den = totalShares + VIRTUAL_SHARES;
  const oneShare = den > 0n ? num / den : 10_000_000n;
  return Number(oneShare) / 10_000_000;
}

export function computeExecFeeBps(baseFeeBps: bigint, spreadBps: bigint): bigint {
  return baseFeeBps + spreadBps / 2n;
}

export function computeLagFeeBps(rawMedian: bigint, safePrice: bigint, targetLev: bigint): bigint {
  if (rawMedian <= 0n || safePrice <= 0n || rawMedian === safePrice) return 0n;
  const gap = rawMedian > safePrice ? rawMedian - safePrice : safePrice - rawMedian;
  const levAbs = targetLev < 0n ? -targetLev : targetLev;
  const lag = (gap * levAbs * BPS_DENOM) / safePrice;
  return lag < 5_000n ? lag : 5_000n;
}

export function bucketExposureXlm(bucketXlm: bigint, targetLev: bigint, isCoinMargined: boolean): bigint {
  const eff = isCoinMargined
    ? targetLev - 1n < 0n
      ? -(targetLev - 1n)
      : targetLev - 1n
    : targetLev < 0n
    ? -targetLev
    : targetLev;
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
  if (prevPrice <= 0n || emaPrice <= 0n) {
    return { safePrice: rawMedian, newEma: rawMedian };
  }
  if (dtSec <= 0n) {
    return { safePrice: prevPrice, newEma: emaPrice };
  }

  // Step 1: dt-scaled micro-step slew cap (5%/sec, clamped [1, 5]s => max +/- 25%/step)
  const dtEff = dtSec < 1n ? 1n : dtSec > MAX_SLEW_SEC ? MAX_SLEW_SEC : dtSec;
  const maxStep = (prevPrice * (MAX_SLEW_BPS_PER_SEC * dtEff)) / BPS_DENOM;
  const slewLo = prevPrice > maxStep ? prevPrice - maxStep : 1n;
  const slewHi = prevPrice + maxStep;
  const slewClamped = rawMedian < slewLo ? slewLo : rawMedian > slewHi ? slewHi : rawMedian;

  // Step 2: +/- 25% twist clamp against 300s EMA
  const maxTwist = (emaPrice * MAX_TWIST_BPS) / BPS_DENOM;
  const twistLo = emaPrice > maxTwist ? emaPrice - maxTwist : 1n;
  const twistHi = emaPrice + maxTwist;
  const safePrice = slewClamped < twistLo ? twistLo : slewClamped > twistHi ? twistHi : slewClamped;

  // Linear 300s EMA update matching math.rs
  const emaDt = dtSec < 0n ? 0n : dtSec > EMA_WINDOW_SEC ? EMA_WINDOW_SEC : dtSec;
  const rawEma = emaPrice + ((safePrice - emaPrice) * emaDt) / EMA_WINDOW_SEC;
  const newEma = rawEma > 1n ? rawEma : 1n;
  return { safePrice, newEma };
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

  const rawDelta = isCoinMargined
    ? (bucketXlm * (targetLev - 1n) * (pNow - pLast)) / pNow
    : (bucketXlm * targetLev * (pNow - pLast)) / pLast;

  if (rawDelta > 0n) {
    const cap = lpXlm > 0n ? lpXlm : 0n;
    return rawDelta < cap ? rawDelta : cap;
  }
  const pctRes = bucketXlm / 100n;
  const minResidual = pctRes > 1n ? pctRes : 1n;
  const maxLoss = bucketXlm > minResidual ? bucketXlm - minResidual : 0n;
  return -rawDelta > maxLoss ? -maxLoss : rawDelta;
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
  const effDepth = emaDepthXlm < lpXlm ? emaDepthXlm : lpXlm;
  if (effDepth <= 0n) return 0n;
  const maxTotalExp = (effDepth * MAX_EXPOSURE_BPS) / BPS_DENOM;
  if (maxTotalExp <= totalExposureXlm) return 0n;
  const headroom = maxTotalExp - totalExposureXlm;
  const effLev = effectiveLeverageAbs(targetLev, isCoinMargined);
  if (effLev <= 0n) return headroom;
  return headroom / effLev;
}
