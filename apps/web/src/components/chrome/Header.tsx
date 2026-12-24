import React, { useEffect, useRef, useState } from "react";
import { Check, Copy, Lock, LogOut, RefreshCw, Shield, Unlock, Wallet } from "lucide-react";
import { WorkspaceTab } from "../../hooks/useUrlTab";
import { LoadStatus } from "../../hooks/useWicklessData";
import { formatUsdE7, formatXlm, middleTruncate } from "../../lib/format";
import { OracleQuote, WalletSession } from "../../lib/stellar";

interface HeaderProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  status: LoadStatus;
  btcQuote: OracleQuote | undefined;
  pqLocked: boolean;
  wallet: WalletSession | null;
  walletXlm: bigint | null;
  busy: string | null;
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

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  onSelectTab,
  status,
  btcQuote,
  pqLocked,
  wallet,
  walletXlm,
  busy,
  onConnectFreighter,
  onConnectDemo,
  onResetDemo,
  onDisconnect,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const popRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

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
          <span className="brand-mark" aria-hidden="true">
            W
          </span>
          <span>WICKLESS</span>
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
          <div className="oracle-chip tnum" title="Live multi-oracle price feed on Stellar Testnet">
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
                BTC {formatUsdE7(btcQuote.median_price_e7)} · {btcQuote.sources_used} Feeds
              </span>
            ) : (
              <span>Oracle offline</span>
            )}
          </div>

          <div className="wallet-wrap" ref={popRef}>
            <button
              type="button"
              className={`btn btn-sm interactive ${wallet ? "" : "btn-primary"}`}
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              onClick={() => setMenuOpen((o) => !o)}
            >
              <Wallet size={14} aria-hidden="true" />
              {wallet ? (
                <span className="mono">{middleTruncate(wallet.publicKey, 4, 4)}</span>
              ) : (
                <span>Connect Wallet</span>
              )}
            </button>

            {menuOpen && (
              <div className="wallet-popover" role="menu" aria-label="Wallet controls">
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
                            setMenuOpen(false);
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
                            setMenuOpen(false);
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
                          setMenuOpen(false);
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
                        setMenuOpen(false);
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
                      Sign directly with Freighter or launch an auto-funded Testnet Demo Sponsor account in one click.
                    </p>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary interactive"
                      disabled={Boolean(busy)}
                      onClick={() => {
                        setMenuOpen(false);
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
                        setMenuOpen(false);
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
