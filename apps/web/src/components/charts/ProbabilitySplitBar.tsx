import React from "react";
import { formatXlm } from "../../lib/format";

interface ProbabilitySplitBarProps {
  labels: [string, string];
  stakes: [bigint, bigint];
  userStakes?: [bigint, bigint];
  selectedOutcome: number | null;
  disabled?: boolean;
  onSelectOutcome?: (outcomeIdx: number) => void;
}

export const ProbabilitySplitBar: React.FC<ProbabilitySplitBarProps> = ({
  labels,
  stakes,
  userStakes,
  selectedOutcome,
  disabled,
  onSelectOutcome,
}) => {
  const total = stakes[0] + stakes[1];
  const hasPool = total > 0n;
  const rawYesPct = hasPool ? Number((stakes[0] * 1000n) / total) / 10 : 50;
  const rawNoPct = hasPool ? 100 - rawYesPct : 50;

  // Honest widths: never fabricate a 4% bar on a 0-stake side!
  const barYesPct = !hasPool
    ? 50
    : stakes[0] === 0n
    ? 0
    : stakes[1] === 0n
    ? 100
    : Math.max(4, Math.min(96, rawYesPct));
  const barNoPct = 100 - barYesPct;

  const formatOdds = (sideStake: bigint) => {
    if (!hasPool) return "Open";
    if (sideStake === 0n) return "First bet";
    return `${(Number(total) / Number(sideStake)).toFixed(2)}x`;
  };

  return (
    <div>
      <div className="prob-bar-head tnum">
        <span className="text-long">
          {labels[0]} · {Math.round(rawYesPct)}%
        </span>
        <span className="text-short">
          {Math.round(rawNoPct)}% · {labels[1]}
        </span>
      </div>
      <div
        className="prob-track"
        role="img"
        aria-label={`${labels[0]} ${Math.round(rawYesPct)}%, ${labels[1]} ${Math.round(rawNoPct)}%`}
      >
        {barYesPct > 0 && <div className="prob-seg-yes" style={{ width: `${barYesPct}%` }} />}
        {barNoPct > 0 && <div className="prob-seg-no" style={{ width: `${barNoPct}%` }} />}
      </div>
      {onSelectOutcome && (
        <div className="outcome-pick-row" style={{ marginTop: "10px" }}>
          {[0, 1].map((idx) => {
            const mine = userStakes?.[idx] ?? 0n;
            return (
              <button
                key={idx}
                type="button"
                disabled={disabled}
                className={`btn btn-sm interactive ${
                  selectedOutcome === idx ? (idx === 0 ? "btn-long" : "btn-short") : ""
                }`}
                aria-pressed={selectedOutcome === idx}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectOutcome(idx);
                }}
              >
                <span>{labels[idx]}</span>
                <span className="mono tnum" style={{ opacity: 0.82 }}>
                  {formatOdds(stakes[idx])}
                  {mine > 0n ? ` · You ${formatXlm(mine, 1)}` : ` (${formatXlm(stakes[idx], 0)} XLM)`}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
