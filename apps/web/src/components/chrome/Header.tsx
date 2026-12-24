import React, { useEffect, useRef, useState } from "react";
import { Check, Copy, History, Lock, LogOut, RefreshCw, Shield, Unlock, Wallet } from "lucide-react";
import { WorkspaceTab } from "../../hooks/useUrlTab";
import { LoadStatus } from "../../hooks/useWicklessData";
import { formatRelativeAge, formatSmartUsdE7, formatXlm, middleTruncate } from "../../lib/format";
import { OracleQuote, WalletSession } from "../../lib/stellar";
import { AssetBadge } from "../common/AssetBadge";

interface HeaderProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  status: LoadStatus;
  quotes: Record<string, OracleQuote>;
  nowSec: number;
  pqLocked: boolean;
  wallet: WalletSession | null;
  walletXlm: bigint | null;
  activityCount: number;
  refreshing: boolean;
  busy: string | null;
  onRefresh: () => void;
  onOpenActivity: () => void;
  onConnectFreighter: () => void;
  onConnectDemo: () => void;
  onResetDemo: () => void;
  onDisconnect: () => void;
}

const TABS: Array<{ id: WorkspaceTab; label: string }> = [
  { id: "trade", label: "Trade" },
  { id: "predict", label: "Predict" },
  { id: "earn", label: "Earn" },
  { id: "vault", label: "PQ Vault" },
];

const HEALTH_FEEDS = ["BTC", "ETH", "SOL", "XLM", "XAU", "EUR"];

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  onSelectTab,
  status,
  quotes,
  nowSec,
  pqLocked,
  wallet,
  walletXlm,
  activityCount,
  refreshing,
  busy,
  onRefresh,
  onOpenActivity,
  onConnectFreighter,
  onConnectDemo,
  onResetDemo,
  onDisconnect,
}) => {
  const [walletMenuOpen, setWalletMenuOpen] = useState(false);
  const [oracleOpen, setOracleOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const walletPopRef = useRef<HTMLDivElement | null>(null);
  const oraclePopRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!walletMenuOpen && !oracleOpen) return;
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (walletMenuOpen && walletPopRef.current && !walletPopRef.current.contains(target)) {
        setWalletMenuOpen(false);
      }
      if (oracleOpen && oraclePopRef.current && !oraclePopRef.current.contains(target)) {
        setOracleOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setWalletMenuOpen(false);
        setOracleOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [walletMenuOpen, oracleOpen]);

  const handleTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    let nextIdx: number | null = null;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % TABS.length;
    else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + TABS.length) % TABS.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = TABS.length - 1;
    if (nextIdx !== null) {
      e.preventDefault();
      tabRefs.current[nextIdx]?.focus();
    }
  };

  const handleCopy = async () => {
    if (!wallet) return;
    try {
      await navigator.clipboard.writeText(wallet.publicKey);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const btcQuote = quotes.BTC;

  return (
    <header className="header">
      <div className="header-inner">
        <a
          href="?tab=trade"
          className="brand"
          onClick={(e) => {
            e.preventDefault();
            onSelectTab("trade");
          }}
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <line x1="3.5" y1="5.5" x2="20.5" y2="5.5" stroke="#17222d" strokeWidth="1.6" strokeLinecap="round" />
            <rect x="8.5" y="7.8" width="7" height="8.4" rx="2" fill="#0d7a64" />
            <line x1="3.5" y1="18.5" x2="20.5" y2="18.5" stroke="#17222d" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
          <span>WICKLESS</span>
          <span className="brand-sub">Testnet</span>
        </a>

        <nav className="nav-tabs" role="tablist" aria-label="WICKLESS workspaces">
          {TABS.map((t, idx) => {
            const selected = activeTab === t.id;
            return (
              <button
                key={t.id}
                ref={(el) => {
                  tabRefs.current[idx] = el;
                }}
                id={`tab-${t.id}`}
                type="button"
                role="tab"
                aria-selected={selected}
                tabIndex={selected ? 0 : -1}
                className="nav-tab interactive"
                onClick={() => onSelectTab(t.id)}
                onKeyDown={(e) => handleTabKeyDown(e, idx)}
              >
                {t.id === "vault" &&
                  (pqLocked ? (
                    <Lock size={13} className="nav-lock-armed" aria-hidden="true" />
                  ) : (
                    <Unlock size={13} aria-hidden="true" />
                  ))}
                <span>{t.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="header-right">
          {/* Interactive Multi-Oracle Health Popover */}
          <div className="wallet-wrap" ref={oraclePopRef}>
            <button
              type="button"
              className="oracle-chip oracle-btn tnum interactive"
              aria-expanded={oracleOpen}
              aria-haspopup="dialog"
              title="Inspect live Stellar Testnet multi-oracle feeds"
              onClick={() => {
                setOracleOpen((o) => !o);
                setWalletMenuOpen(false);
              }}
            >
              <span
                className={`status-dot ${
                  status === "loading" ? "loading" : btcQuote ? "live" : "warn"
                }`}
                aria-hidden="true"
              />
              {status === "loading" ? (
                <span>Syncing oracles…</span>
              ) : btcQuote ? (
                <span>
                  BTC {formatSmartUsdE7(btcQuote.median_price_e7, true)} · {btcQuote.sources_used} Feeds
                </span>
              ) : (
                <span>Oracle offline</span>
              )}
            </button>

            {oracleOpen && (
              <div className="oracle-popover tray-enter" role="dialog" aria-label="Live Stellar oracle health">
                <div className="row-between" style={{ fontSize: "12px" }}>
                  <strong>Live Multi-Oracle Feeds</strong>
                  <span className="tag tag-long">Reflector + RedStone</span>
                </div>
                <div>
                  {HEALTH_FEEDS.map((sym) => {
                    const q = quotes[sym];
                    return (
                      <div key={sym} className="oracle-feed-row">
                        <div className="row-inline" style={{ gap: "7px" }}>
                          <AssetBadge symbol={sym} size={20} />
                          <div>
                            <div style={{ fontWeight: 700 }}>{sym}</div>
                            <div style={{ color: "var(--ink-muted)", fontSize: "11px" }}>
                              {q
                                ? `${q.sources_used} ${q.sources_used === 1 ? "feed" : "feeds"} · ${q.spread_bps.toString()} bps`
                                : "Pending"}
                            </div>
                          </div>
                        </div>
                        <div style={{ textAlign: "right" }} className="tnum">
                          <div style={{ fontWeight: 700 }}>
                            {q ? formatSmartUsdE7(q.median_price_e7) : "—"}
                          </div>
                          <div style={{ color: "var(--ink-muted)", fontSize: "11px" }}>
                            {q ? formatRelativeAge(Number(q.latest_ts), nowSec) : "—"}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Sync Live Testnet State */}
          <button
            type="button"
            className="btn btn-icon interactive"
            aria-label="Sync live Stellar Testnet state"
            title="Sync live Stellar Testnet state"
            disabled={refreshing}
            onClick={onRefresh}
          >
            <RefreshCw size={13} className={refreshing ? "spin" : ""} aria-hidden="true" />
          </button>

          {/* Transaction Activity Log Button */}
          <button
            type="button"
            className="btn btn-sm interactive"
            aria-label={`Open transaction activity log (${activityCount} items)`}
            title="Transaction Activity Log (A)"
            onClick={onOpenActivity}
          >
            <History size={13} aria-hidden="true" />
            {activityCount > 0 && <span className="activity-count tnum">{activityCount}</span>}
          </button>

          {/* Wallet Controls Popover */}
          <div className="wallet-wrap" ref={walletPopRef}>
            <button
              type="button"
              className={`btn btn-sm interactive ${wallet ? "" : "btn-primary"}`}
              aria-expanded={walletMenuOpen}
              aria-haspopup="dialog"
              onClick={() => {
                setWalletMenuOpen((o) => !o);
                setOracleOpen(false);
              }}
            >
              <Wallet size={14} aria-hidden="true" />
              {wallet ? (
                <span className="mono">{middleTruncate(wallet.publicKey, 4, 4)}</span>
              ) : (
                <span>Connect Wallet</span>
              )}
            </button>

            {walletMenuOpen && (
              <div className="wallet-popover tray-enter" role="dialog" aria-label="Wallet details and actions">
                {wallet ? (
                  <>
                    <div className="row-between" style={{ fontSize: "12px" }}>
                      <span style={{ fontWeight: 600 }}>
                        {wallet.mode === "freighter" ? "Freighter Wallet" : "Testnet Demo Sponsor"}
                      </span>
                      <span className="tag tag-neutral tnum">
                        {walletXlm !== null ? `${formatXlm(walletXlm, 1)} XLM` : "…"}
                      </span>
                    </div>
                    <div className="wallet-popover-addr">
                      <span className="mono">{middleTruncate(wallet.publicKey, 8, 6)}</span>
                      <button
                        type="button"
                        className="btn btn-icon btn-ghost interactive"
                        aria-label="Copy Stellar address"
                        onClick={handleCopy}
                      >
                        {copied ? <Check size={13} /> : <Copy size={13} />}
                      </button>
                    </div>
                    {wallet.mode === "demo" ? (
                      <>
                        <button
                          type="button"
                          className="btn btn-sm interactive"
                          disabled={Boolean(busy)}
                          onClick={() => {
                            setWalletMenuOpen(false);
                            onConnectFreighter();
                          }}
                        >
                          <Shield size={13} aria-hidden="true" />
                          Switch to Freighter
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm interactive"
                          disabled={Boolean(busy)}
                          onClick={() => {
                            setWalletMenuOpen(false);
                            onResetDemo();
                          }}
                        >
                          <RefreshCw size={13} aria-hidden="true" />
                          Fresh Demo Account (10k XLM)
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-sm interactive"
                        disabled={Boolean(busy)}
                        onClick={() => {
                          setWalletMenuOpen(false);
                          onConnectDemo();
                        }}
                      >
                        Switch to Demo Sponsor
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost interactive"
                      onClick={() => {
                        setWalletMenuOpen(false);
                        onDisconnect();
                      }}
                    >
                      <LogOut size={13} aria-hidden="true" />
                      Disconnect
                    </button>
                  </>
                ) : (
                  <>
                    <p className="prose-note" style={{ fontSize: "12.5px" }}>
                      Sign directly with Freighter (Testnet) or launch an auto-funded Demo Sponsor account in one click.
                    </p>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary interactive"
                      disabled={Boolean(busy)}
                      onClick={() => {
                        setWalletMenuOpen(false);
                        onConnectFreighter();
                      }}
                    >
                      <Wallet size={13} aria-hidden="true" />
                      Connect Freighter
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm interactive"
                      disabled={Boolean(busy)}
                      onClick={() => {
                        setWalletMenuOpen(false);
                        onConnectDemo();
                      }}
                    >
                      Use 1-Click Demo Sponsor
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
};
