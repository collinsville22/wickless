import React from "react";
import { buildRangeLabels, formatXlm } from "../../lib/format";

interface RangeHistogramProps {
  thresholdsE7: bigint[];
  outcomeCount: number;
  outcomeStakes: bigint[];
  userStakes?: bigint[];
  spotPriceE7?: bigint | null;
  selectedOutcome: number | null;
  winningOutcome?: number | null;
  disabled?: boolean;
  onSelectOutcome?: (outcomeIdx: number) => void;
}

/**
 * Kalshi / Swiss Clearinghouse Precision Distribution:
 * Borderless architectural rows with full-bleed proportional fill underlay,
 * zero 2-line label wrapping, live Spot indicator dot, and right-aligned % + multiplier.
 */
export const RangeHistogram: React.FC<RangeHistogramProps> = ({
  thresholdsE7,
  outcomeCount,
  outcomeStakes,
  userStakes,
  spotPriceE7,
  selectedOutcome,
  winningOutcome,
  disabled,
  onSelectOutcome,
}) => {
  const labels = buildRangeLabels(thresholdsE7, outcomeCount);
  const total = outcomeStakes.reduce((acc, v) => acc + v, 0n);

  let spotBucketIdx: number | null = null;
  if (spotPriceE7 != null && thresholdsE7.length === outcomeCount - 1 && thresholdsE7.length > 0) {
    spotBucketIdx = outcomeCount - 1;
    for (let i = 0; i < thresholdsE7.length; i++) {
      if (spotPriceE7 < thresholdsE7[i]) {
        spotBucketIdx = i;
        break;
      }
    }
  }

  return (
    <div className="rhist" role="group" aria-label="Price range distribution buckets">
      {labels.map((label, idx) => {
        const stake = outcomeStakes[idx] ?? 0n;
        const mine = userStakes?.[idx] ?? 0n;
        const pct = total > 0n ? Number((stake * 1000n) / total) / 10 : 0;
        const fillW = total > 0n ? (stake > 0n ? Math.max(3, pct) : 0) : 0;
        const rawMult = total > 0n && stake > 0n ? Number(total) / Number(stake) : null;
        const mult =
          rawMult === null ? "Open" : rawMult >= 1000 ? ">999x" : `${rawMult.toFixed(2)}x`;
        const isSelected = selectedOutcome === idx;
        const isSpotHere = spotBucketIdx === idx;
        const isWinner = winningOutcome === idx;

        return (
          <button
            key={idx}
            type="button"
            disabled={disabled}
            className={`rhist__row interactive ${isWinner ? "rhist__row--won" : ""}`}
            aria-pressed={isSelected}
            onClick={(e) => {
              e.stopPropagation();
              onSelectOutcome?.(idx);
            }}
          >
            {/* Proportional soft fill underlay */}
            <span
              className="rhist__fill"
              aria-hidden="true"
              style={{ width: `${fillW}%` }}
            />

            <span className="rhist__left">
              <span className="rhist__label mono">{label}</span>
              {isSpotHere && spotPriceE7 != null && (
                <span className="rhist__spot" title="Current live oracle spot falls in this range">
                  <span className="rhist__spot-dot" aria-hidden="true" />
                  Spot
                </span>
              )}
              {isWinner && <span className="tag tag-long">Won</span>}
              {mine > 0n && (
                <span className="rhist__mine mono">You {formatXlm(mine, 1)}</span>
              )}
            </span>

            <span className="rhist__right mono">
              <span className="rhist__mult">{mult}</span>
              <span className="rhist__pct">{total > 0n ? `${Math.round(pct)}%` : "—"}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
};
