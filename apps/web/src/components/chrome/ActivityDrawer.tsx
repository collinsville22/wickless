import React, { useEffect } from "react";
import { AlertTriangle, CheckCircle2, ExternalLink, ShieldAlert, Trash2, X } from "lucide-react";
import { formatRelativeAge } from "../../lib/format";
import { EXPLORER_TX_BASE } from "../../lib/stellar";
import { ReceiptTone } from "./ReceiptToast";

export interface ActivityEntry {
  id: string;
  tsSec: number;
  label: string;
  tone: ReceiptTone;
  title: string;
  detail: string;
  txHashes: string[];
}

interface ActivityDrawerProps {
  open: boolean;
  items: ActivityEntry[];
  nowSec: number;
  onClose: () => void;
  onClear: () => void;
}

export const ActivityDrawer: React.FC<ActivityDrawerProps> = ({
  open,
  items,
  nowSec,
  onClose,
  onClear,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Live Testnet transaction activity log"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="activity-drawer tray-enter">
        <div className="activity-drawer-head">
          <div>
            <strong style={{ fontSize: "15px" }}>Testnet Activity</strong>
            <div style={{ fontSize: "12px", color: "var(--ink-muted)" }}>
              Auditable receipts &amp; on-chain refusals
            </div>
          </div>
          <div className="row-inline">
            {items.length > 0 && (
              <button
                type="button"
                className="btn btn-sm btn-ghost interactive"
                onClick={onClear}
              >
                <Trash2 size={13} aria-hidden="true" />
                <span>Clear</span>
              </button>
            )}
            <button
              type="button"
              className="btn btn-icon btn-ghost interactive"
              aria-label="Close activity log"
              onClick={onClose}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="activity-drawer-body">
          {items.length === 0 ? (
            <div style={{ padding: "28px 12px", textAlign: "center", color: "var(--ink-muted)", fontSize: "13px" }}>
              No Testnet transactions recorded in this session yet. Click <strong>1-Click Live Trade</strong> or{" "}
              <strong>Unsigned Withdraw Refusal (#15)</strong> to verify live Soroban execution.
            </div>
          ) : (
            items.map((item) => (
              <article key={item.id} className="activity-item">
                <div className="row-between">
                  <span
                    className={`tag ${
                      item.tone === "ok"
                        ? "tag-long"
                        : item.tone === "refusal"
                        ? "tag-warn"
                        : "tag-short"
                    }`}
                  >
                    {item.tone === "ok" && <CheckCircle2 size={11} aria-hidden="true" />}
                    {item.tone === "refusal" && <ShieldAlert size={11} aria-hidden="true" />}
                    {item.tone === "err" && <AlertTriangle size={11} aria-hidden="true" />}
                    <span>
                      {item.tone === "ok"
                        ? "Confirmed"
                        : item.tone === "refusal"
                        ? "On-Chain Refusal"
                        : "Error"}
                    </span>
                  </span>
                  <span className="mono tnum" style={{ fontSize: "11px", color: "var(--ink-muted)" }}>
                    {formatRelativeAge(item.tsSec, nowSec)}
                  </span>
                </div>
                <div style={{ fontSize: "13px", fontWeight: 700 }}>{item.title}</div>
                <div style={{ fontSize: "12px", color: "var(--ink-secondary)", lineHeight: 1.4 }}>
                  {item.detail}
                </div>
                {item.txHashes.length > 0 && (
                  <div className="row-inline" style={{ marginTop: "2px" }}>
                    {item.txHashes.map((hash, i) => (
                      <a
                        key={hash}
                        href={`${EXPLORER_TX_BASE}${hash}`}
                        target="_blank"
                        rel="noreferrer"
                        className="link-inline mono"
                        style={{ fontSize: "11.5px" }}
                      >
                        {item.txHashes.length > 1 ? `Tx #${i + 1}: ` : ""}
                        {hash.slice(0, 10)}…
                        <ExternalLink size={11} aria-hidden="true" />
                      </a>
                    ))}
                  </div>
                )}
              </article>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
