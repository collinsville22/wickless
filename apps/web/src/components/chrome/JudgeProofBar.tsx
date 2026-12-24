import React from "react";
import { Play, RefreshCw, ShieldAlert } from "lucide-react";

interface JudgeProofBarProps {
  busy: string | null;
  refreshing: boolean;
  onTryLiveTrade: () => void;
  onTestRefusal: () => void;
  onRefresh: () => void;
}

export const JudgeProofBar: React.FC<JudgeProofBarProps> = ({
  busy,
  refreshing,
  onTryLiveTrade,
  onTestRefusal,
  onRefresh,
}) => {
  return (
    <div className="proof-rail" role="region" aria-label="Live Testnet verification shortcuts">
      <div className="proof-rail-inner">
        <p className="proof-rail-copy">
          Zero-liquidation leverage &amp; predictions backed by live Stellar Testnet oracles and Protocol 30 ML-DSA-65.
        </p>
        <div className="proof-rail-actions">
          <button
            type="button"
            className="btn btn-sm btn-primary interactive"
            disabled={Boolean(busy)}
            onClick={onTryLiveTrade}
          >
            <Play size={12} aria-hidden="true" />
            {busy === "Try Live Trade" ? "Executing…" : "Try Live Trade"}
          </button>
          <button
            type="button"
            className="btn btn-sm btn-refusal interactive"
            disabled={Boolean(busy)}
            onClick={onTestRefusal}
          >
            <ShieldAlert size={13} aria-hidden="true" />
            {busy === "Test On-Chain Refusal" ? "Verifying…" : "Test On-Chain Refusal"}
          </button>
          <button
            type="button"
            className="btn btn-icon interactive"
            aria-label="Sync live Stellar Testnet state"
            title="Sync live Stellar Testnet state"
            disabled={refreshing}
            onClick={onRefresh}
          >
            <RefreshCw size={14} className={refreshing ? "spin" : ""} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
};
