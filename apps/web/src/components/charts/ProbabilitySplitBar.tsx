import React from "react";
import { formatXlm } from "../../lib/format";

interface ProbabilitySplitBarProps {
  labels: [string, string];
  stakes: [bigint, bigint];
  selectedOutcome: number | null;
  disabled?: boolean;
  onSelectOutcome?: (outcomeIdx: number) => void;
}

export const ProbabilitySplitBar: React.FC<ProbabilitySplitBarProps> = ({
  labels,
  stakes,
  selectedOutcome,
  disabled,
  onSelectOutcome,
}) => {
  const total = stakes[0] + stakes[1];
  const rawYesPct = total > 0n ? Number((stakes[0] * 1000n) / total) / 10 : 50;
  const rawNoPct = total > 0n ? 100 - rawYesPct : 50;
  const barYesPct = total > 0n ? Math.max(4, Math.min(96, rawYesPct)) : 50;
  const barNoPct = 100 - barYesPct;

  const yesOdds = stakes[0] > 0n && total > 0n ? (Number(total) / Number(stakes[0])).toFixed(2) + "x" : "2.00x";
  const noOdds = stakes[1] > 0n && total > 0n ? (Number(total) / Number(stakes[1])).toFixed(2) + "x" : "2.00x";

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
      <div className="prob-track" role="img" aria-label={`${labels[0]} ${Math.round(rawYesPct)}%, ${labels[1]} ${Math.round(rawNoPct)}%`}>
        <div className="prob-seg-yes" style={{ width: `${barYesPct}%` }} />
        <div className="prob-seg-no" style={{ width: `${barNoPct}%` }} />
      </div>
      {onSelectOutcome && (
        <div className="outcome-pick-row" style={{ marginTop: "10px" }}>
          <button
            type="button"
            disabled={disabled}
            className={`btn btn-sm interactive ${selectedOutcome === 0 ? "btn-long" : ""}`}
            aria-pressed={selectedOutcome === 0}
            onClick={(e) => {
              e.stopPropagation();
              onSelectOutcome(0);
            }}
          >
            <span>{labels[0]}</span>
            <span className="mono tnum" style={{ opacity: 0.8 }}>
              {yesOdds} ({formatXlm(stakes[0], 0)} XLM)
            </span>
          </button>
          <button
            type="button"
            disabled={disabled}
            className={`btn btn-sm interactive ${selectedOutcome === 1 ? "btn-short" : ""}`}
            aria-pressed={selectedOutcome === 1}
            onClick={(e) => {
              e.stopPropagation();
              onSelectOutcome(1);
            }}
          >
            <span>{labels[1]}</span>
            <span className="mono tnum" style={{ opacity: 0.8 }}>
              {noOdds} ({formatXlm(stakes[1], 0)} XLM)
            </span>
          </button>
        </div>
      )}
    </div>
  );
};
