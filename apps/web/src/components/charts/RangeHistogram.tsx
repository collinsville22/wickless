import React from "react";
import { buildRangeLabels, formatSmartUsdE7, formatXlm } from "../../lib/format";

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
    <div className="range-bars" role="group" aria-label="Price range outcome buckets">
      {labels.map((label, idx) => {
        const stake = outcomeStakes[idx] ?? 0n;
        const mine = userStakes?.[idx] ?? 0n;
        const pct = total > 0n ? Number((stake * 1000n) / total) / 10 : 0;
        const barW = total > 0n ? (stake > 0n ? Math.max(4, pct) : 0) : 0;
        const isSelected = selectedOutcome === idx;
        const isSpotHere = spotBucketIdx === idx;
        const isWinner = winningOutcome === idx;

        return (
          <button
            key={idx}
            type="button"
            disabled={disabled}
            className="range-bar-btn interactive"
            aria-pressed={isSelected}
            onClick={(e) => {
              e.stopPropagation();
              onSelectOutcome?.(idx);
            }}
          >
            <span className="tnum" style={{ fontWeight: 600 }}>
              {label}
              {isSpotHere && spotPriceE7 != null ? " · Spot" : ""}
              {isWinner ? " · Won" : ""}
              {mine > 0n ? ` · You ${formatXlm(mine, 1)}` : ""}
            </span>
            <span className="range-bar-track" aria-hidden="true">
              {barW > 0 && (
                <span
                  className="range-bar-fill"
                  style={{
                    width: `${barW}%`,
                    background: isWinner ? "var(--long)" : undefined,
                  }}
                />
              )}
            </span>
            <span className="mono tnum" style={{ textAlign: "right", color: "var(--ink-secondary)" }}>
              {total > 0n ? `${Math.round(pct)}%` : "Open"}
            </span>
          </button>
        );
      })}
      {spotPriceE7 != null && (
        <div className="row-between" style={{ fontSize: "12px", color: "var(--ink-muted)", paddingTop: "2px" }}>
          <span>Live multi-oracle spot: {formatSmartUsdE7(spotPriceE7)}</span>
          <span className="tnum">Pool staked: {formatXlm(total)} XLM</span>
        </div>
      )}
    </div>
  );
};
