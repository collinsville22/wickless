import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, History, Lock, LogOut, RefreshCw, Shield, Unlock, Wallet } from "lucide-react";
import { WorkspaceTab } from "../../hooks/useUrlTab";
import { LoadStatus } from "../../hooks/useWicklessData";
import { formatRelativeAge, formatSmartUsdE7, formatXlm, middleTruncate } from "../../lib/format";
import { computeRedeemAssets } from "../../lib/math";
import {
  LeverageBucket,
  OracleQuote,
  PoolState,
  PredictionMarket,
  UserPredictionPosition,
  WalletSession,
} from "../../lib/stellar";
import { AssetBadge } from "../common/AssetBadge";
import { SlidingTabs } from "../ui/SlidingTabs";

interface HeaderProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  status: LoadStatus;
  quotes: Record<string, OracleQuote>;
  nowSec: number;
  pqLocked: boolean;
  wallet: WalletSession | null;
  walletXlm: bigint | null;
  poolState: PoolState | null;
  buckets: LeverageBucket[];
  userBucketShares: Record<number, bigint>;
  userLpShares: bigint;
  predictions: PredictionMarket[];
  userPredictionPositions: Record<number, UserPredictionPosition>;
  activityCount: number;
  refreshing: boolean;
  busy: string | null;
  onRefresh: () => void;
  onOpenActivity: () => void;
  onJumpToBucket: (bucketId: number) => void;
  onConnectFreighter: () => void;
  onConnectDemo: () => void;
  onResetDemo: () => void;
  onDisconnect: () => void;
}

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
  poolState,
  buckets,
  userBucketShares,
  userLpShares,
  predictions,
  userPredictionPositions,
  activityCount,
  refreshing,
  busy,
  onRefresh,
  onOpenActivity,
  onJumpToBucket,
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
        e.preventDefault();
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

  const navItems = useMemo(
    () => [
      { id: "trade" as const, label: "Trade" },
      { id: "predict" as const, label: "Predict" },
      { id: "earn" as const, label: "Earn" },
      {
        id: "vault" as const,
        label: "PQ Vault",
        icon: pqLocked ? (
          <Lock size={12} className="nav-lock-armed" aria-hidden="true" />
        ) : (
          <Unlock size={12} aria-hidden="true" />
        ),
      },
    ],
    [pqLocked]
  );

  // Portfolio positions rendered cleanly inside Wallet Popover (zero page-level layout shift!)
  const heldBuckets = useMemo(() => {
    return buckets
      .map((b) => {
        const shares = userBucketShares[Number(b.id)] ?? 0n;
        const valXlm = shares > 0n ? computeRedeemAssets(shares, b.total_shares, b.bucket_xlm) : 0n;
        return { bucket: b, shares, valXlm };
      })
      .filter((x) => x.shares > 0n);
  }, [buckets, userBucketShares]);

  const lpValXlm = useMemo(() => {
    if (!poolState || userLpShares <= 0n) return 0n;
    return computeRedeemAssets(userLpShares, poolState.lp_total_shares, poolState.lp_xlm);
  }, [poolState, userLpShares]);

  const activeBetsCount = useMemo(() => {
    let count = 0;
    for (const m of predictions) {
      const pos = userPredictionPositions[Number(m.id)];
      if (!pos || pos.totalStake <= 0n || pos.claimed) continue;
      if (!m.resolved) {
        count += 1;
      } else {
        const winIdx = Number(m.winning_outcome);
        const winStake = pos.stakesByOutcome[winIdx] ?? 0n;
        const winPool = m.outcome_stakes[winIdx] ?? 0n;
        if (winStake > 0n || winPool === 0n) count += 1;
      }
    }
    return count;
  }, [predictions, userPredictionPositions]);

  const liveFeedCount = useMemo(
    () => HEALTH_FEEDS.filter((sym) => Boolean(quotes[sym])).length,
    [quotes]
  );
  const walletConnecting =
    busy === "Demo Sponsor" || busy === "Connect Freighter" || busy === "Reset Demo";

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
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <line x1="3.5" y1="5.5" x2="20.5" y2="5.5" stroke="#111113" strokeWidth="1.6" strokeLinecap="round" />
            <rect x="8.5" y="7.8" width="7" height="8.4" rx="2" fill="#13734c" />
            <line x1="3.5" y1="18.5" x2="20.5" y2="18.5" stroke="#111113" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
          <span>WICKLESS</span>
        </a>

        <SlidingTabs
          items={navItems}
          value={activeTab}
          onChange={onSelectTab}
          ariaLabel="WICKLESS workspaces"
          variant="pill"
          idPrefix="tab"
        />

        <div className="header-right">
          {/* Workspace-Agnostic Network & Oracle Pulse Pill */}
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
                  status === "loading"
                    ? "loading"
                    : status === "ready" && liveFeedCount === HEALTH_FEEDS.length
                    ? "live"
                    : liveFeedCount > 0
                    ? "warn"
                    : "warn"
                }`}
                aria-hidden="true"
              />
              {status === "loading" ? (
                <span>Syncing…</span>
              ) : status === "ready" && liveFeedCount > 0 ? (
                <span>
                  <span className="oracle-chip__prefix">Testnet · </span>
                  {liveFeedCount === HEALTH_FEEDS.length ? "Live" : `${liveFeedCount}/${HEALTH_FEEDS.length} Feeds`}
                </span>
              ) : (
                <span>Offline</span>
              )}
            </button>

            {oracleOpen && (
              <div className="oracle-popover" role="dialog" aria-label="Live Stellar price feeds">
                <div className="row-between" style={{ fontSize: "12px" }}>
                  <strong style={{ fontWeight: 560 }}>Live Price Feeds</strong>
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost interactive"
                    disabled={refreshing}
                    onClick={onRefresh}
                  >
                    <RefreshCw size={12} className={refreshing ? "spin" : ""} aria-hidden="true" />
                    <span>{refreshing ? "Syncing…" : "Refresh"}</span>
                  </button>
                </div>
                <div>
                  {HEALTH_FEEDS.map((sym) => {
                    const q = quotes[sym];
                    return (
                      <div key={sym} className="oracle-feed-row">
                        <div className="row-inline" style={{ gap: "8px" }}>
                          <AssetBadge symbol={sym} size={20} />
                          <div>
                            <div style={{ fontWeight: 560 }}>{sym}</div>
                            <div style={{ color: "var(--ink-muted)", fontSize: "11px" }}>
                              {q
                                ? `${q.sources_used} ${q.sources_used === 1 ? "feed" : "feeds"}${
                                    q.spread_bps > 0n
                                      ? ` · ${(Number(q.spread_bps) / 100).toFixed(2)}% spread`
                                      : ""
                                  }`
                                : "Pending"}
                            </div>
                          </div>
                        </div>
                        <div style={{ textAlign: "right" }} className="mono">
                          <div style={{ fontWeight: 500 }}>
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

          {/* Transaction Activity Log Trigger */}
          <button
            type="button"
            className="btn btn-sm interactive"
            aria-label={`Open transaction activity log (${activityCount} items)`}
            title="Transaction Activity Log (A)"
            onClick={onOpenActivity}
          >
            <History size={13} aria-hidden="true" />
            {activityCount > 0 && <span className="activity-count">{activityCount}</span>}
          </button>

          {/* Wallet Pill + Unified Positions Popover */}
          <div className="wallet-wrap" ref={walletPopRef}>
            <button
              type="button"
              className={`btn btn-sm interactive ${wallet ? "" : "btn-primary"}`}
              data-leading="true"
              aria-expanded={walletMenuOpen}
              aria-haspopup="dialog"
              onClick={() => {
                setWalletMenuOpen((o) => !o);
                setOracleOpen(false);
              }}
            >
              <Wallet size={13} aria-hidden="true" />
              {walletConnecting ? (
                <span>Connecting…</span>
              ) : wallet ? (
                <span className="mono">
                  {walletXlm !== null ? `${formatXlm(walletXlm, 0)} XLM` : middleTruncate(wallet.publicKey, 4, 4)}
                </span>
              ) : (
                <span>Connect</span>
              )}
            </button>

            {walletMenuOpen && (
              <div className="wallet-popover" role="dialog" aria-label="Wallet and live positions">
                {wallet ? (
                  <>
                    <div className="row-between" style={{ fontSize: "12px" }}>
                      <span style={{ fontWeight: 560 }}>
                        {wallet.mode === "freighter" ? "Freighter Wallet" : "Demo Wallet (Testnet)"}
                      </span>
                      <span className="tag tag-neutral">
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

                    {(heldBuckets.length > 0 || lpValXlm > 0n || activeBetsCount > 0) && (
                      <div className="wallet-positions">
                        <div className="ledger-cell-label" style={{ padding: "0 4px 2px" }}>
                          Positions
                        </div>
                        {heldBuckets.map(({ bucket, valXlm }) => (
                          <button
                            key={Number(bucket.id)}
                            type="button"
                            className="wallet-pos-row interactive"
                            onClick={() => {
                              setWalletMenuOpen(false);
                              onJumpToBucket(Number(bucket.id));
                            }}
                          >
                            <span className="row-inline" style={{ gap: "7px", fontWeight: 540 }}>
                              <AssetBadge symbol={bucket.asset} size={18} />
                              <span>{bucket.name}</span>
                            </span>
                            <span className="mono">{formatXlm(valXlm, 2)} XLM</span>
                          </button>
                        ))}
                        {lpValXlm > 0n && (
                          <button
                            type="button"
                            className="wallet-pos-row interactive"
                            onClick={() => {
                              setWalletMenuOpen(false);
                              onSelectTab("earn");
                            }}
                          >
                            <span style={{ fontWeight: 540 }}>Earn Pool Deposit</span>
                            <span className="mono">{formatXlm(lpValXlm, 2)} XLM</span>
                          </button>
                        )}
                        {activeBetsCount > 0 && (
                          <button
                            type="button"
                            className="wallet-pos-row interactive"
                            onClick={() => {
                              setWalletMenuOpen(false);
                              onSelectTab("predict");
                            }}
                          >
                            <span style={{ fontWeight: 540 }}>Active Predictions</span>
                            <span className="mono">{activeBetsCount} open</span>
                          </button>
                        )}
                      </div>
                    )}

                    <div style={{ display: "flex", flexDirection: "column", gap: "6px", borderTop: "1px solid var(--border-subtle)", paddingTop: "8px" }}>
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
                            <span>Switch to Freighter</span>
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
                            <span>Reset Demo (10k XLM)</span>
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
                          <span>Switch to Demo Wallet</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost interactive"
                        disabled={Boolean(busy)}
                        onClick={() => {
                          setWalletMenuOpen(false);
                          onDisconnect();
                        }}
                      >
                        <LogOut size={13} aria-hidden="true" />
                        <span>Disconnect</span>
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="prose-note" style={{ fontSize: "12.5px" }}>
                      Connect Freighter or try instantly with a free 10,000 XLM Testnet demo wallet.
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
                      <span>Connect Freighter</span>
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
                      <span>Try Demo (10k XLM)</span>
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
