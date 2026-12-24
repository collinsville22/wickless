import React, { useMemo } from "react";
import { Lock, Unlock } from "lucide-react";
import { WorkspaceTab } from "../../hooks/useUrlTab";
import { formatXlm } from "../../lib/format";
import { computeRedeemAssets } from "../../lib/math";
import {
  LeverageBucket,
  PoolState,
  PqVaultLock,
  PredictionMarket,
  UserPredictionPosition,
  WalletSession,
} from "../../lib/stellar";
import { AssetBadge } from "../common/AssetBadge";

interface PortfolioStripProps {
  wallet: WalletSession | null;
  walletXlm: bigint | null;
  poolState: PoolState | null;
  buckets: LeverageBucket[];
  userBucketShares: Record<number, bigint>;
  userLpShares: bigint;
  predictions: PredictionMarket[];
  userPredictionPositions: Record<number, UserPredictionPosition>;
  pqLock: PqVaultLock | null;
  onJumpToBucket: (bucketId: number) => void;
  onJumpToTab: (tab: WorkspaceTab) => void;
}

export const PortfolioStrip: React.FC<PortfolioStripProps> = ({
  wallet,
  walletXlm,
  poolState,
  buckets,
  userBucketShares,
  userLpShares,
  predictions,
  userPredictionPositions,
  pqLock,
  onJumpToBucket,
  onJumpToTab,
}) => {
  const heldBuckets = useMemo(() => {
    return buckets
      .map((b) => {
        const shares = userBucketShares[Number(b.id)] ?? 0n;
        const valXlm =
          shares > 0n ? computeRedeemAssets(shares, b.total_shares, b.bucket_xlm) : 0n;
        return { bucket: b, shares, valXlm };
      })
      .filter((x) => x.shares > 0n);
  }, [buckets, userBucketShares]);

  const lpValXlm = useMemo(() => {
    if (!poolState || userLpShares <= 0n) return 0n;
    return computeRedeemAssets(userLpShares, poolState.lp_total_shares, poolState.lp_xlm);
  }, [poolState, userLpShares]);

  const { activeBetCount, claimableCount, totalBetXlm } = useMemo(() => {
    let active = 0;
    let claimable = 0;
    let staked = 0n;
    for (const m of predictions) {
      const pos = userPredictionPositions[Number(m.id)];
      if (!pos || pos.totalStake <= 0n) continue;
      if (!m.resolved) {
        active += 1;
        staked += pos.totalStake;
      } else if (!pos.claimed) {
        const winStake = pos.stakesByOutcome[Number(m.winning_outcome)] ?? 0n;
        const winPool = m.outcome_stakes[Number(m.winning_outcome)] ?? 0n;
        if (winStake > 0n || (winPool === 0n && pos.totalStake > 0n)) {
          claimable += 1;
        }
      }
    }
    return { activeBetCount: active, claimableCount: claimable, totalBetXlm: staked };
  }, [predictions, userPredictionPositions]);

  if (!wallet) return null;

  const totalTokensXlm = heldBuckets.reduce((acc, x) => acc + x.valXlm, 0n);
  const totalProtocolXlm = totalTokensXlm + lpValXlm + totalBetXlm;

  return (
    <div className="portfolio-strip" role="region" aria-label="Your live protocol positions">
      <div className="portfolio-metrics tnum">
        <div className="portfolio-item">
          <span className="portfolio-label">Wallet</span>
          <strong>{walletXlm !== null ? `${formatXlm(walletXlm, 1)} XLM` : "—"}</strong>
        </div>
        <div className="portfolio-item">
          <span className="portfolio-label">In Protocol</span>
          <strong>{formatXlm(totalProtocolXlm, 2)} XLM</strong>
        </div>
        {lpValXlm > 0n && (
          <button
            type="button"
            className="pos-chip interactive tnum"
            onClick={() => onJumpToTab("earn")}
          >
            <span>Earn LP</span>
            <span>{formatXlm(lpValXlm, 1)} XLM</span>
          </button>
        )}
        {(activeBetCount > 0 || claimableCount > 0) && (
          <button
            type="button"
            className="pos-chip interactive tnum"
            onClick={() => onJumpToTab("predict")}
          >
            <span>
              {activeBetCount} {activeBetCount === 1 ? "Bet" : "Bets"}
            </span>
            {claimableCount > 0 && (
              <span className="text-long">· {claimableCount} Claimable</span>
            )}
          </button>
        )}
      </div>

      <div className="portfolio-pills">
        {heldBuckets.map(({ bucket, valXlm }) => (
          <button
            key={Number(bucket.id)}
            type="button"
            className="pos-chip interactive tnum"
            onClick={() => onJumpToBucket(Number(bucket.id))}
          >
            <AssetBadge symbol={bucket.asset} size={16} />
            <span>{bucket.name}</span>
            <span style={{ color: "var(--ink-muted)" }}>{formatXlm(valXlm, 1)} XLM</span>
          </button>
        ))}

        <button
          type="button"
          className="pos-chip interactive"
          onClick={() => onJumpToTab("vault")}
        >
          {pqLock?.locked ? (
            <>
              <Lock size={11} className="text-pq" aria-hidden="true" />
              <span className="text-pq">PQ Armed</span>
            </>
          ) : (
            <>
              <Unlock size={11} aria-hidden="true" />
              <span>PQ Unlocked</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
};
