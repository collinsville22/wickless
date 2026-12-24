import React from "react";
import { AlertTriangle, CheckCircle2, ExternalLink, ShieldAlert, X } from "lucide-react";
import { EXPLORER_TX_BASE } from "../../lib/stellar";

export type ReceiptTone = "ok" | "refusal" | "err";

export interface ReceiptNotice {
  tone: ReceiptTone;
  title: string;
  detail: string;
  txHash?: string;
  rawError?: string;
}

interface ReceiptToastProps {
  receipt: ReceiptNotice | null;
  onDismiss: () => void;
}

export const ReceiptToast: React.FC<ReceiptToastProps> = ({ receipt, onDismiss }) => {
  if (!receipt) return null;

  return (
    <div
      className={`receipt-toast ${receipt.tone}`}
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

      {(receipt.txHash || receipt.rawError) && (
        <div className="receipt-meta">
          {receipt.txHash && (
            <a
              href={`${EXPLORER_TX_BASE}${receipt.txHash}`}
              target="_blank"
              rel="noreferrer"
              className="link-inline mono"
            >
              View on Stellar Expert ({receipt.txHash.slice(0, 10)}…)
              <ExternalLink size={12} aria-hidden="true" />
            </a>
          )}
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
