import React from "react";
import { AlertTriangle, CheckCircle2, ExternalLink, ShieldAlert, X } from "lucide-react";
import { EXPLORER_TX_BASE } from "../../lib/stellar";

export type ReceiptTone = "ok" | "refusal" | "err";

export interface ReceiptNotice {
  tone: ReceiptTone;
  title: string;
  detail: string;
  txHash?: string;
  txHashes?: string[];
  rawError?: string;
}

interface ReceiptToastProps {
  receipt: ReceiptNotice | null;
  onDismiss: () => void;
}

export const ReceiptToast: React.FC<ReceiptToastProps> = ({ receipt, onDismiss }) => {
  if (!receipt) return null;

  const hashes = receipt.txHashes?.length
    ? receipt.txHashes
    : receipt.txHash
    ? [receipt.txHash]
    : [];

  return (
    <div
      className={`receipt-toast ${receipt.tone} tray-enter`}
      role={receipt.tone === "err" ? "alert" : "status"}
      aria-live={receipt.tone === "err" ? "assertive" : "polite"}
    >
      <div className="receipt-toast-head">
        <div>
          <div className="receipt-title">
            {receipt.tone === "ok" && <CheckCircle2 size={15} className="text-long" aria-hidden="true" />}
            {receipt.tone === "refusal" && <ShieldAlert size={15} className="text-warn" aria-hidden="true" />}
            {receipt.tone === "err" && <AlertTriangle size={15} className="text-short" aria-hidden="true" />}
            <span>{receipt.title}</span>
          </div>
          <div className="receipt-detail" style={{ marginTop: "4px" }}>
            {receipt.detail}
          </div>
        </div>
        <button
          type="button"
          className="btn btn-icon btn-ghost interactive"
          aria-label="Dismiss notification"
          onClick={onDismiss}
        >
          <X size={15} aria-hidden="true" />
        </button>
      </div>

      {hashes.length > 0 && (
        <div className="receipt-meta">
          {hashes.map((hash, idx) => (
            <a
              key={hash}
              href={`${EXPLORER_TX_BASE}${hash}`}
              target="_blank"
              rel="noreferrer"
              className="link-inline mono"
            >
              {hashes.length > 1 ? `Tx #${idx + 1} on Stellar Expert` : "View on Stellar Expert"} (
              {hash.slice(0, 10)}…)
              <ExternalLink size={12} aria-hidden="true" />
            </a>
          ))}
        </div>
      )}

      {receipt.rawError && (
        <details className="diag-details">
          <summary>Technical diagnostic</summary>
          <pre className="diag-pre">{receipt.rawError}</pre>
        </details>
      )}
    </div>
  );
};
