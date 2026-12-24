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
    const mult = Number(total) / Number(sideStake);
    return mult >= 1000 ? ">999x" : `${mult.toFixed(2)}x`;
  };

  return (
    <div>
      <div
        className="prob-track"
        role="img"
        aria-label={`${labels[0]} ${Math.round(rawYesPct)}%, ${labels[1]} ${Math.round(rawNoPct)}%`}
      >
        {barYesPct > 0 && <div className="prob-seg-yes" style={{ width: `${barYesPct}%` }} />}
        {barNoPct > 0 && <div className="prob-seg-no" style={{ width: `${barNoPct}%` }} />}
      </div>
      {onSelectOutcome && (
        <div className="outcome-pick-row" style={{ marginTop: "8px" }}>
          {[0, 1].map((idx) => {
            const mine = userStakes?.[idx] ?? 0n;
            const pct = idx === 0 ? Math.round(rawYesPct) : Math.round(rawNoPct);
            return (
              <button
                key={idx}
                type="button"
                disabled={disabled}
                className={`outcome-btn interactive ${
                  idx === 0 ? "outcome-btn--yes" : "outcome-btn--no"
                }`}
                aria-pressed={selectedOutcome === idx}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectOutcome(idx);
                }}
              >
                <span>
                  {labels[idx]} <span className="mono">{pct}%</span>
                </span>
                <span className="mono" style={{ fontSize: "11.5px", color: "var(--ink-muted)" }}>
                  {mine > 0n ? `You ${formatXlm(mine, 1)}` : formatOdds(stakes[idx])}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
