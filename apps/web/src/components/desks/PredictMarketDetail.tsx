import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  ExternalLink,
  Gavel,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import { ProbabilitySplitBar } from "../charts/ProbabilitySplitBar";
import { RangeHistogram } from "../charts/RangeHistogram";
import { StrikePriceChart, StrikeScrubReadout } from "../charts/StrikePriceChart";
import { AssetBadge } from "../common/AssetBadge";
import { CustomSelect } from "../ui/CustomSelect";
import { MorphButton } from "../ui/MorphButton";
import { RollingNumber } from "../ui/RollingNumber";
import { SlidingSegmented } from "../ui/SlidingSegmented";
import { SlidingTabs } from "../ui/SlidingTabs";
import { getAssetMeta } from "../../lib/assets";
import {
  buildRangeLabels,
  formatCountdown,
  formatRelativeAge,
  formatSmartUsdE7,
  formatSmartUsdNumber,
  formatXlm,
  middleTruncate,
} from "../../lib/format";
import { GAS_BUFFER_STROOPS } from "../../lib/math";
import {
  EXPLORER_CONTRACT_BASE,
  EXPLORER_TX_BASE,
  OracleQuote,
  PoolConfig,
  PredictionMarket,
  UserPredictionPosition,
} from "../../lib/stellar";
import { fetchOnChainProtocolTape, OnChainTapeItem } from "../../lib/tape";
import { parsePositiveDecimal } from "../../lib/validators";

interface PredictMarketDetailProps {
  contractId: string;
  nativeTokenId: string;
  market: PredictionMarket;
  userPosition?: UserPredictionPosition;
  quote?: OracleQuote;
  poolConfig: PoolConfig | null;
  userXlmBalance: bigint | null;
  nowSec: number;
  lastSyncedAt: number | null;
  overlayOpen?: boolean;
  busy: string | null;
  initialOutcome?: number;
  onBack: () => void;
  onBet: (marketId: number, outcome: number, amountStroops: bigint) => void;
  onResolvePrice: (marketId: number) => void;
  onProposeOutcome: (marketId: number, outcome: number) => void;
  onChallengeOutcome: (marketId: number) => void;
  onFinalizeOutcome: (marketId: number) => void;
  onClaimPayout: (marketId: number) => void;
  onRefundMarket: (marketId: number) => void;
}

const REFUND_GRACE_SEC = 86_400;

const DETAIL_TABS = [
  { id: "rules" as const, label: "Rules" },
  { id: "tape" as const, label: "Activity" },
  { id: "position" as const, label: "My Bets" },
];

function formatSettlementTimestamp(epochSec: number): string {
  const d = new Date(epochSec * 1000);
  if (Number.isNaN(d.getTime())) return "—";
  const local = d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  const utc = d.toLocaleTimeString(undefined, {
    timeZone: "UTC",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return `${local} (${utc} UTC)`;
}

export const PredictMarketDetail: React.FC<PredictMarketDetailProps> = ({
  contractId,
  nativeTokenId,
  market,
  userPosition,
  quote,
  poolConfig,
  userXlmBalance,
  nowSec,
  lastSyncedAt,
  overlayOpen = false,
  busy,
  initialOutcome = 0,
  onBack,
  onBet,
  onResolvePrice,
  onProposeOutcome,
  onChallengeOutcome,
  onFinalizeOutcome,
  onClaimPayout,
  onRefundMarket,
}) => {
  const [selectedOutcome, setSelectedOutcome] = useState<number>(() =>
    initialOutcome >= 0 && initialOutcome < Number(market.outcome_count) ? initialOutcome : 0
  );
  const [betInput, setBetInput] = useState<string>("25");
  const [betTouched, setBetTouched] = useState<boolean>(false);
  const [detailTab, setDetailTab] = useState<"rules" | "tape" | "position">("rules");
  const [scrubReadout, setScrubReadout] = useState<StrikeScrubReadout | null>(null);
  const [tape, setTape] = useState<OnChainTapeItem[]>([]);
  const [tapeLoading, setTapeLoading] = useState<boolean>(false);
  const [tapeError, setTapeError] = useState<string | null>(null);
  const [tapeScope, setTapeScope] = useState<"market" | "all">("market");
  const tapeReqIdRef = useRef(0);
  const lastTapeSyncRef = useRef<number | null>(lastSyncedAt);

  const marketId = Number(market.id);
  const kind = Number(market.kind);
  const labels = useMemo(
    () => buildRangeLabels(market.thresholds_e7, Number(market.outcome_count)),
    [market.thresholds_e7, market.outcome_count]
  );

  useEffect(() => {
    setSelectedOutcome((prev) => (prev < Number(market.outcome_count) ? prev : 0));
  }, [market.id, market.outcome_count]);

  // Escape key returns to directory unless an overlay/select handled it or user is typing
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || overlayOpen) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      if (e.key === "Escape") onBack();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onBack, overlayOpen]);

  // Lazy-fetch real on-chain tape when Activity tab is opened (respects 25s cache)
  const loadTape = (force = false) => {
    const reqId = ++tapeReqIdRef.current;
    setTapeLoading(true);
    setTapeError(null);
    void fetchOnChainProtocolTape(contractId, nativeTokenId, force)
      .then((items) => {
        if (reqId === tapeReqIdRef.current) setTape(items);
      })
      .catch((err) => {
        if (reqId === tapeReqIdRef.current) {
          setTapeError(err instanceof Error ? err.message : "Failed to load on-chain activity.");
        }
      })
      .finally(() => {
        if (reqId === tapeReqIdRef.current) setTapeLoading(false);
      });
  };

  useEffect(() => {
    if (detailTab !== "tape") {
      lastTapeSyncRef.current = lastSyncedAt;
      return;
    }
    const syncedChanged = lastSyncedAt !== null && lastSyncedAt !== lastTapeSyncRef.current;
    lastTapeSyncRef.current = lastSyncedAt;
    loadTape(syncedChanged);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detailTab, contractId, nativeTokenId, lastSyncedAt]);

  const filteredTape = useMemo(() => {
    if (tapeScope === "all") return tape;
    return tape.filter((t) => t.marketId === marketId);
  }, [tape, tapeScope, marketId]);

  const challengeWindowSec = poolConfig ? Number(poolConfig.challenge_window_sec) : null;
  const bondAmountXlm = poolConfig ? formatXlm(poolConfig.bond_amount, 0) : null;

  const expiry = Number(market.expiry_ts);
  const remaining = expiry - nowSec;
  const expired = remaining <= 0;
  const propTs = Number(market.proposal_ts);
  const challengeRemaining =
    market.proposal_active && challengeWindowSec !== null
      ? propTs + challengeWindowSec - nowSec
      : null;
  const refundWindowOpen =
    !market.resolved &&
    (Boolean(market.cancelled) ||
      (!market.proposal_active && nowSec >= expiry + REFUND_GRACE_SEC) ||
      (market.disputed && nowSec >= propTs + REFUND_GRACE_SEC));
  const canRefund =
    refundWindowOpen &&
    Boolean(userPosition && userPosition.totalStake > 0n && !userPosition.claimed);

  // Distance to strike for Binary Price markets
  const strikeDistance = useMemo(() => {
    if (kind !== 0 || !quote || market.thresholds_e7.length !== 1) return null;
    const spot = Number(quote.median_price_e7);
    const strike = Number(market.thresholds_e7[0]);
    if (strike <= 0) return null;
    const pct = ((spot - strike) / strike) * 100;
    return { pct, above: spot >= strike, strikeE7: market.thresholds_e7[0] };
  }, [kind, quote, market.thresholds_e7]);

  // Leading outcome probability for Event markets
  const leadingProb = useMemo(() => {
    const total = market.total_staked_xlm;
    if (total <= 0n) return { label: labels[0] ?? "YES", pct: 50 };
    let bestIdx = 0;
    let bestStake = -1n;
    market.outcome_stakes.forEach((s, i) => {
      if (s > bestStake) {
        bestStake = s;
        bestIdx = i;
      }
    });
    return {
      label: labels[bestIdx] ?? `#${bestIdx + 1}`,
      pct: Math.round(Number((bestStake * 100n) / total)),
    };
  }, [market.outcome_stakes, market.total_staked_xlm, labels]);

  const parsedBet = parsePositiveDecimal(betInput);
  const betStroops = parsedBet.ok ? parsedBet.stroops : 0n;
  const availableSpendStroops =
    userXlmBalance !== null && userXlmBalance > GAS_BUFFER_STROOPS
      ? userXlmBalance - GAS_BUFFER_STROOPS
      : 0n;

  const betError = useMemo(() => {
    if (!parsedBet.ok) return betTouched ? parsedBet.error : null;
    if (userXlmBalance !== null && betStroops > availableSpendStroops) {
      return `Exceeds spendable balance (${formatXlm(availableSpendStroops, 2)} XLM after 2 XLM reserve).`;
    }
    return null;
  }, [betTouched, parsedBet, userXlmBalance, betStroops, availableSpendStroops]);

  const payoutEstimate = useMemo(() => {
    if (!parsedBet.ok) return null;
    const stakeXlm = parsedBet.value;
    const netStake = stakeXlm * 0.99;
    const prevOutXlm = Number(market.outcome_stakes[selectedOutcome] ?? 0n) / 1e7;
    const prevTotXlm = Number(market.total_staked_xlm) / 1e7;
    const newOut = prevOutXlm + netStake;
    const newTot = prevTotXlm + netStake;
    const estReturn = newOut > 0 ? (netStake / newOut) * newTot : netStake;
    const profit = estReturn - stakeXlm;
    const roiPct = stakeXlm > 0 ? (profit / stakeXlm) * 100 : 0;
    const mult = stakeXlm > 0 ? estReturn / stakeXlm : 1;
    const postProb = newTot > 0 ? (newOut / newTot) * 100 : 50;
    const counterPool = prevTotXlm - prevOutXlm;
    return { netStake, estReturn, roiPct, mult, postProb, hasCounterPool: counterPool > 0 };
  }, [market, parsedBet, selectedOutcome]);

  const claimableXlm = useMemo(() => {
    if (!market.resolved || !userPosition || userPosition.claimed) return 0n;
    const winIdx = Number(market.winning_outcome);
    const winPool = market.outcome_stakes[winIdx] ?? 0n;
    if (winPool === 0n) return userPosition.totalStake;
    const myWinStake = userPosition.stakesByOutcome[winIdx] ?? 0n;
    if (myWinStake <= 0n) return 0n;
    return (myWinStake * market.total_staked_xlm) / winPool;
  }, [market, userPosition]);

  const handleSubmitBet = (e: React.FormEvent) => {
    e.preventDefault();
    setBetTouched(true);
    if (Boolean(poolConfig?.paused) || !parsedBet.ok) return;
    if (userXlmBalance !== null && betStroops > availableSpendStroops) return;
    onBet(marketId, selectedOutcome, betStroops);
  };

  const step1 = expired || market.proposal_active || market.resolved;
  const step2 = market.proposal_active || market.resolved;
  const step3 = market.disputed ? "disputed" : market.resolved ? "done" : market.proposal_active ? "active" : "";
  const step4 = market.resolved;

  return (
    <div>
      {/* Top Breadcrumb Bar */}
      <div className="detail-breadcrumb">
        <button
          type="button"
          className="btn btn-sm btn-ghost interactive"
          data-leading="true"
          onClick={onBack}
        >
          <ArrowLeft size={14} aria-hidden="true" />
          <span>All Markets</span>
        </button>

        <div className="row-inline mono" style={{ fontSize: "12px", color: "var(--ink-muted)" }}>
          <span>#{marketId}</span>
          <span>·</span>
          <span>{kind === 0 ? "Up / Down" : kind === 1 ? "Price Range" : "Yes / No Event"}</span>
          <span>·</span>
          <span>Closes {formatSettlementTimestamp(expiry)}</span>
        </div>
      </div>

      <div className="workbench">
        {/* Left 65% Individual Market Stage */}
        <div className="stage">
          <section className="stage-section" aria-label={`Market #${marketId} overview and chart`}>
            <div className="verdict-head" style={{ marginBottom: "18px" }}>
              <div style={{ display: "flex", gap: "12px", alignItems: "flex-start", minWidth: 0, flex: 1 }}>
                {kind !== 2 && <AssetBadge symbol={market.asset} size={32} />}
                <div style={{ minWidth: 0, flex: 1 }}>
                  <h1 className="verdict-title">{market.title}</h1>
                  <div className="verdict-sub mono" style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                    {market.resolved ? (
                      <span className="tag tag-long">
                        Settled: {labels[Number(market.winning_outcome)] ?? `#${Number(market.winning_outcome) + 1}`}
                      </span>
                    ) : refundWindowOpen ? (
                      <span className="tag tag-short">Refund Mode</span>
                    ) : market.disputed ? (
                      <span className="tag tag-warn">Disputed</span>
                    ) : market.proposal_active ? (
                      <span className="tag tag-warn">Challenge Window</span>
                    ) : expired ? (
                      <span className="tag tag-warn">Ready to Settle</span>
                    ) : (
                      <span className="tag tag-neutral">
                        <Clock size={11} aria-hidden="true" />
                        {formatCountdown(remaining)}
                      </span>
                    )}
                    <span>Pool {formatXlm(market.total_staked_xlm, 2)} XLM</span>
                    {strikeDistance && (
                      <span className={strikeDistance.above ? "text-long" : "text-short"}>
                        · {strikeDistance.pct >= 0 ? "+" : ""}
                        {strikeDistance.pct.toFixed(2)}% vs {formatSmartUsdE7(strikeDistance.strikeE7, true)} strike
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="kpi-stack">
                <p className="kpi-value">
                  {kind !== 2 ? (
                    scrubReadout ? (
                      <RollingNumber value={formatSmartUsdNumber(scrubReadout.priceUsd)} />
                    ) : quote ? (
                      <RollingNumber value={formatSmartUsdE7(quote.median_price_e7)} />
                    ) : (
                      "—"
                    )
                  ) : (
                    <RollingNumber value={`${leadingProb.pct}%`} unit={leadingProb.label} splitDecimals={false} />
                  )}
                </p>
                <div className="verdict-sub mono">
                  {scrubReadout
                    ? `${scrubReadout.timeLabel} · Live Feed`
                    : kind !== 2
                    ? `Live ${market.asset} price`
                    : "Current odds"}
                </div>
              </div>
            </div>

            {/* Hero Visualization tailored to Market Kind */}
            {kind !== 2 ? (
              <StrikePriceChart
                asset={market.asset}
                thresholdsE7={market.thresholds_e7}
                poolConfig={poolConfig}
                onScrubChange={setScrubReadout}
              />
            ) : (
              <div className="pq-pipeline" style={{ borderTop: "none", paddingTop: 0, marginBottom: "14px" }}>
                <div className={`pq-stage ${!expired ? "pq-stage--active" : ""}`}>
                  <span className="pq-stage__num mono">01</span>
                  <span className="pq-stage__title">Betting Open</span>
                  <span className="pq-stage__sub mono">{step1 ? "Closed" : formatCountdown(remaining)}</span>
                </div>
                <div className={`pq-stage ${expired && !market.proposal_active && !market.resolved ? "pq-stage--active" : ""}`}>
                  <span className="pq-stage__num mono">02</span>
                  <span className="pq-stage__title">Result Proposed</span>
                  <span className="pq-stage__sub mono">{step2 ? "Posted" : bondAmountXlm ? `${bondAmountXlm} XLM bond` : "Bonded"}</span>
                </div>
                <div className={`pq-stage ${step3 === "active" || step3 === "disputed" ? "pq-stage--active" : ""}`}>
                  <span className="pq-stage__num mono">03</span>
                  <span className="pq-stage__title">{market.disputed ? "In Dispute" : "Dispute Window"}</span>
                  <span className="pq-stage__sub mono">
                    {market.disputed
                      ? "24h refund"
                      : challengeRemaining !== null && challengeRemaining > 0
                      ? formatCountdown(challengeRemaining)
                      : challengeWindowSec !== null
                      ? `${challengeWindowSec}s window`
                      : "—"}
                  </span>
                </div>
                <div className={`pq-stage ${step4 ? "pq-stage--active" : ""}`}>
                  <span className="pq-stage__num mono">04</span>
                  <span className="pq-stage__title">Payouts Live</span>
                  <span className="pq-stage__sub mono">{step4 ? "Claimable" : "Automatic"}</span>
                </div>
              </div>
            )}

            {/* Interactive Outcome Board */}
            <div style={{ marginTop: "18px" }}>
              <div className="ledger-cell-label" style={{ marginBottom: "8px" }}>
                {kind === 1 ? "Pick a Price Range" : "Pick an Outcome"}
              </div>
              {kind === 1 || Number(market.outcome_count) > 2 ? (
                <RangeHistogram
                  thresholdsE7={market.thresholds_e7}
                  outcomeCount={Number(market.outcome_count)}
                  outcomeStakes={market.outcome_stakes}
                  userStakes={userPosition?.stakesByOutcome}
                  spotPriceE7={quote?.median_price_e7 ?? null}
                  selectedOutcome={selectedOutcome}
                  winningOutcome={market.resolved ? Number(market.winning_outcome) : null}
                  disabled={market.resolved}
                  onSelectOutcome={setSelectedOutcome}
                />
              ) : (
                <ProbabilitySplitBar
                  labels={[labels[0] ?? "YES", labels[1] ?? "NO"]}
                  stakes={[market.outcome_stakes[0] ?? 0n, market.outcome_stakes[1] ?? 0n]}
                  userStakes={
                    userPosition
                      ? [userPosition.stakesByOutcome[0] ?? 0n, userPosition.stakesByOutcome[1] ?? 0n]
                      : undefined
                  }
                  selectedOutcome={selectedOutcome}
                  disabled={market.resolved}
                  onSelectOutcome={setSelectedOutcome}
                />
              )}
            </div>
          </section>

          {/* Per-Market Intelligence Dock (Rules · Live Tape · Your Position) */}
          <section className="stage-section" aria-label="Market rules, on-chain tape, and position">
            <div className="row-between" style={{ marginBottom: "14px", alignItems: "flex-end" }}>
              <SlidingTabs
                items={DETAIL_TABS}
                value={detailTab}
                onChange={setDetailTab}
                ariaLabel="Market details"
                variant="underline"
              />
              {detailTab === "tape" && (
                <div className="row-inline" style={{ gap: "6px" }}>
                  <SlidingSegmented
                    options={[
                      { value: "market" as const, label: `Market #${marketId}` },
                      { value: "all" as const, label: "All Protocol" },
                    ]}
                    value={tapeScope}
                    onChange={setTapeScope}
                    ariaLabel="On-chain tape filter"
                    size="sm"
                  />
                  <button
                    type="button"
                    className="btn btn-icon btn-ghost interactive"
                    aria-label="Refresh on-chain tape"
                    onClick={() => loadTape(true)}
                  >
                    <RefreshCw size={12} className={tapeLoading ? "spin" : ""} aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>

            {detailTab === "rules" && (
              <div className="kv-list">
                <div className="kv-row">
                  <span className="kv-label">How It Settles</span>
                  <span className="kv-val" style={{ maxWidth: "420px" }}>
                    {kind === 0
                      ? `Pays ${labels[0]} if live ${market.asset} price is at or above ${formatSmartUsdE7(
                          market.thresholds_e7[0] ?? 0n
                        )} at close; otherwise ${labels[1]}.`
                      : kind === 1
                      ? `Pays the price range containing live ${market.asset} price at close.`
                      : `Anyone posts the result with a ${bondAmountXlm ?? "—"} XLM bond (${challengeWindowSec ?? "—"}s dispute window). Disputed Testnet markets unlock full 24h stake & bond refund (2-of-3 ML-DSA-65 referee keys burned on Testnet).`}
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-label">Closes At</span>
                  <span className="kv-val mono">{formatSettlementTimestamp(expiry)}</span>
                </div>
                <div className="kv-row">
                  <span className="kv-label">Pool Fee</span>
                  <span className="kv-val mono">1.00% (80% to Earn Pool LPs)</span>
                </div>
                <div className="kv-row">
                  <span className="kv-label">Safety Refund</span>
                  <span className="kv-val">100% refundable if unsettled 24h after close</span>
                </div>
                {poolConfig && (
                  <div className="kv-row">
                    <span className="kv-label">Contracts</span>
                    <span className="row-inline">
                      <a
                        href={`${EXPLORER_CONTRACT_BASE}${contractId}`}
                        target="_blank"
                        rel="noreferrer"
                        className="link-inline mono"
                        style={{ fontSize: "12px" }}
                      >
                        Pool <ExternalLink size={11} aria-hidden="true" />
                      </a>
                      {kind !== 2 && (
                        <>
                          <a
                            href={`${EXPLORER_CONTRACT_BASE}${
                              getAssetMeta(market.asset).source === "fx"
                                ? poolConfig.oracles.reflector_fx
                                : poolConfig.oracles.reflector_cex
                            }`}
                            target="_blank"
                            rel="noreferrer"
                            className="link-inline mono"
                            style={{ fontSize: "12px" }}
                          >
                            {getAssetMeta(market.asset).source === "fx" ? "Reflector FX" : "Reflector"}{" "}
                            <ExternalLink size={11} aria-hidden="true" />
                          </a>
                          {(market.asset === "BTC" || market.asset === "ETH") && (
                            <a
                              href={`${EXPLORER_CONTRACT_BASE}${
                                market.asset === "BTC"
                                  ? poolConfig.oracles.redstone_btc
                                  : poolConfig.oracles.redstone_eth
                              }`}
                              target="_blank"
                              rel="noreferrer"
                              className="link-inline mono"
                              style={{ fontSize: "12px" }}
                            >
                              RedStone <ExternalLink size={11} aria-hidden="true" />
                            </a>
                          )}
                        </>
                      )}
                    </span>
                  </div>
                )}
              </div>
            )}

            {detailTab === "tape" && (
              <div>
                {tapeLoading && filteredTape.length === 0 ? (
                  <div className="skeleton" style={{ height: "120px", width: "100%" }} />
                ) : tapeError && filteredTape.length === 0 ? (
                  <div className="row-between" style={{ padding: "12px 0" }}>
                    <span className="prose-note text-short">{tapeError}</span>
                    <button
                      type="button"
                      className="btn btn-sm interactive"
                      onClick={() => loadTape(true)}
                    >
                      Retry
                    </button>
                  </div>
                ) : filteredTape.length === 0 ? (
                  <p className="prose-note" style={{ padding: "12px 0" }}>
                    No recent on-chain transfers indexed for Market #{marketId} in the latest ledger window. Switch to{" "}
                    <strong>All Protocol</strong> or place a bet to see it appear live.
                  </p>
                ) : (
                  <div className="data-table-wrap">
                    <table className="data-table mono">
                      <thead>
                        <tr>
                          <th>Time</th>
                          <th>Action</th>
                          <th className="num">Size</th>
                          <th>Account</th>
                          <th className="num">Proof</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredTape.map((item) => (
                          <tr key={item.txHash}>
                            <td style={{ color: "var(--ink-muted)" }}>
                              {formatRelativeAge(item.tsSec, nowSec)}
                            </td>
                            <td>
                              <span className="tape-action">
                                <span
                                  className={`tape-dot ${
                                    item.method.includes("claim") || item.method.includes("buy")
                                      ? "tape-dot--long"
                                      : item.method.includes("sell")
                                      ? "tape-dot--short"
                                      : item.muxId !== undefined
                                      ? "tape-dot--pq"
                                      : "tape-dot--neutral"
                                  }`}
                                  aria-hidden="true"
                                />
                                <span>
                                  {item.method === "bet_prediction"
                                    ? `Bet #${item.marketId ?? marketId}${
                                        item.outcome !== undefined && item.marketId === marketId
                                          ? ` · ${labels[item.outcome] ?? `#${item.outcome + 1}`}`
                                          : ""
                                      }`
                                    : item.method === "deposit_lp_muxed"
                                    ? `Earn Deposit #${item.muxId?.toString() ?? ""}`
                                    : item.method.replace(/_/g, " ")}
                                </span>
                              </span>
                            </td>
                            <td className="num">{formatXlm(item.amountStroops, 2)} XLM</td>
                            <td style={{ color: "var(--ink-secondary)" }}>
                              {item.actor ? middleTruncate(item.actor, 5, 4) : "—"}
                            </td>
                            <td className="num">
                              <a
                                href={`${EXPLORER_TX_BASE}${item.txHash}`}
                                target="_blank"
                                rel="noreferrer"
                                className="link-inline"
                                style={{ fontSize: "11.5px" }}
                              >
                                {item.txHash.slice(0, 8)}…
                                <ExternalLink size={11} aria-hidden="true" />
                              </a>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {detailTab === "position" && (
              <div>
                {!userPosition || userPosition.totalStake <= 0n ? (
                  <p className="prose-note" style={{ padding: "12px 0" }}>
                    You have no active stake in Market #{marketId} yet. Pick an outcome on the right ticket to enter.
                  </p>
                ) : (
                  <div className="data-table-wrap">
                    <table className="data-table mono">
                      <thead>
                        <tr>
                          <th>Outcome</th>
                          <th className="num">Your Stake</th>
                          <th className="num">Pool Share</th>
                          <th className="num">{market.resolved ? "Result" : "Est. Payout if Winner"}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {labels.map((lbl, idx) => {
                          const myStake = userPosition.stakesByOutcome[idx] ?? 0n;
                          if (myStake <= 0n) return null;
                          const outPool = market.outcome_stakes[idx] ?? 0n;
                          const sharePct = outPool > 0n ? Number((myStake * 1000n) / outPool) / 10 : 100;
                          const estPay =
                            outPool > 0n ? (myStake * market.total_staked_xlm) / outPool : myStake;
                          const isWinnerRow = market.resolved && Number(market.winning_outcome) === idx;
                          const zeroWinnerPool =
                            market.resolved && (market.outcome_stakes[Number(market.winning_outcome)] ?? 0n) === 0n;
                          return (
                            <tr key={idx}>
                              <td style={{ fontFamily: "var(--font-sans)", fontWeight: 540 }}>{lbl}</td>
                              <td className="num">{formatXlm(myStake, 2)} XLM</td>
                              <td className="num">{sharePct.toFixed(1)}%</td>
                              <td
                                className={`num ${
                                  market.resolved
                                    ? isWinnerRow || zeroWinnerPool
                                      ? "text-long"
                                      : "text-short"
                                    : "text-long"
                                }`}
                              >
                                {market.resolved
                                  ? isWinnerRow
                                    ? `Won ${formatXlm(estPay, 2)} XLM`
                                    : zeroWinnerPool
                                    ? `Refund ${formatXlm(myStake, 2)} XLM`
                                    : "Lost (0.00 XLM)"
                                  : `${formatXlm(estPay, 2)} XLM`}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>

        {/* Right 35% Dimensional Lifted Sticky Bet / Settlement Ticket */}
        <aside className="ticket-col" aria-label={`Trade Market #${marketId}`}>
          <div className="ticket-frame">
            <div className="ticket">
              {market.resolved ? (
                <>
                  <div className="kv-list">
                    <div className="kv-row">
                      <span className="kv-label">Winning Outcome</span>
                      <span className="kv-val text-long">
                        {labels[Number(market.winning_outcome)] ?? `#${Number(market.winning_outcome) + 1}`}
                      </span>
                    </div>
                    {market.resolved_price_e7 > 0n && (
                      <div className="kv-row">
                        <span className="kv-label">Oracle Settlement Price</span>
                        <span className="kv-val mono">{formatSmartUsdE7(market.resolved_price_e7)}</span>
                      </div>
                    )}
                    <div className="kv-row">
                      <span className="kv-label">Your Claimable Payout</span>
                      <span className={`kv-val mono ${claimableXlm > 0n ? "text-long" : ""}`}>
                        {userPosition?.claimed ? "Claimed ✓" : `${formatXlm(claimableXlm, 2)} XLM`}
                      </span>
                    </div>
                  </div>
                  <MorphButton
                    variant="primary"
                    size="lg"
                    pending={busy === "Claim Payout"}
                    pendingLabel="Claiming…"
                    label={
                      !userPosition
                        ? "Connect Wallet to Check"
                        : userPosition.claimed
                        ? "Payout Claimed"
                        : claimableXlm > 0n
                        ? (market.outcome_stakes[Number(market.winning_outcome)] ?? 0n) === 0n
                          ? `Claim Refund (${formatXlm(claimableXlm, 2)} XLM)`
                          : `Claim ${formatXlm(claimableXlm, 2)} XLM`
                        : userPosition.totalStake > 0n
                        ? "No Winning Stake"
                        : "No Position"
                    }
                    icon={<CheckCircle2 size={15} aria-hidden="true" />}
                    disabled={
                      Boolean(busy) ||
                      !userPosition ||
                      userPosition.claimed ||
                      claimableXlm <= 0n
                    }
                    onClick={() => onClaimPayout(marketId)}
                  />
                </>
              ) : expired ? (
                <>
                  {!market.disputed && !market.cancelled && !refundWindowOpen && (
                    <p className="prose-note" style={{ fontSize: "13px" }}>
                      Betting closed. Trigger permissionless on-chain settlement below.
                    </p>
                  )}
                  {market.cancelled || refundWindowOpen ? (
                    <p className="prose-note text-warn" style={{ fontSize: "13px" }}>
                      24-hour refund window is open. Settlement is closed and eligible bettors can reclaim 100% of their net stake below.
                    </p>
                  ) : kind !== 2 ? (
                    <MorphButton
                      variant="primary"
                      size="lg"
                      pending={busy === "Resolve Price Market"}
                      pendingLabel="Settling Market…"
                      label="Settle Market"
                      icon={<Gavel size={15} aria-hidden="true" />}
                      disabled={Boolean(busy)}
                      onClick={() => onResolvePrice(marketId)}
                    />
                  ) : !market.proposal_active ? (
                    <>
                      <div className="field-group">
                        <span className="field-label">Proposed Winner</span>
                        {labels.length === 2 ? (
                          <SlidingSegmented
                            options={[
                              { value: 0, label: labels[0], tone: "long" },
                              { value: 1, label: labels[1], tone: "short" },
                            ]}
                            value={selectedOutcome}
                            onChange={setSelectedOutcome}
                            ariaLabel="Select proposed winner"
                          />
                        ) : (
                          <CustomSelect
                            options={labels.map((lbl, idx) => ({ value: idx, label: lbl }))}
                            value={selectedOutcome}
                            onChange={setSelectedOutcome}
                            ariaLabel="Select proposed winner"
                          />
                        )}
                      </div>
                      <MorphButton
                        variant="primary"
                        size="lg"
                        pending={busy === "Propose Outcome"}
                        pendingLabel="Posting Bond…"
                        label={bondAmountXlm ? `Propose Winner (${bondAmountXlm} XLM bond)` : "Propose Winner"}
                        icon={<Gavel size={15} aria-hidden="true" />}
                        disabled={Boolean(busy)}
                        onClick={() => onProposeOutcome(marketId, selectedOutcome)}
                      />
                    </>
                  ) : market.disputed ? (
                    <div className="kv-list">
                      <div className="kv-row">
                        <span className="kv-label">Proposer</span>
                        <span className="kv-val mono">{middleTruncate(market.proposer, 5, 4)}</span>
                      </div>
                      {market.challenger && (
                        <div className="kv-row">
                          <span className="kv-label">Challenger</span>
                          <span className="kv-val mono">{middleTruncate(market.challenger, 5, 4)}</span>
                        </div>
                      )}
                      <p className="prose-note text-warn" style={{ fontSize: "12.5px", marginTop: "8px" }}>
                        Disputed on-chain. Testnet ML-DSA-65 referee keys are burned for trustlessness; full stake &amp; bond refund unlocks 24h after proposal.
                      </p>
                    </div>
                  ) : challengeRemaining === null ? (
                    <p className="prose-note" style={{ fontSize: "13px" }}>
                      Syncing dispute window parameters from Stellar Testnet…
                    </p>
                  ) : challengeRemaining > 0 ? (
                    <>
                      <div className="kv-list">
                        <div className="kv-row">
                          <span className="kv-label">Proposed Outcome</span>
                          <span className="kv-val">
                            {labels[Number(market.proposed_outcome)] ?? `#${Number(market.proposed_outcome) + 1}`}
                          </span>
                        </div>
                        <div className="kv-row">
                          <span className="kv-label">Challenge Window</span>
                          <span className="kv-val mono text-warn">
                            {formatCountdown(challengeRemaining)}
                          </span>
                        </div>
                      </div>
                      <MorphButton
                        variant="refusal"
                        size="lg"
                        pending={busy === "Challenge Outcome"}
                        pendingLabel="Submitting Challenge…"
                        label={bondAmountXlm ? `Challenge (${bondAmountXlm} XLM Bond)` : "Challenge Proposal"}
                        icon={<ShieldAlert size={15} aria-hidden="true" />}
                        disabled={Boolean(busy)}
                        onClick={() => onChallengeOutcome(marketId)}
                      />
                    </>
                  ) : (
                    <>
                      <div className="kv-list">
                        <div className="kv-row">
                          <span className="kv-label">Unchallenged Winner</span>
                          <span className="kv-val text-long">
                            {labels[Number(market.proposed_outcome)] ?? `#${Number(market.proposed_outcome) + 1}`}
                          </span>
                        </div>
                      </div>
                      <MorphButton
                        variant="primary"
                        size="lg"
                        pending={busy === "Finalize Outcome"}
                        pendingLabel="Finalizing…"
                        label="Finalize Winner"
                        icon={<CheckCircle2 size={15} aria-hidden="true" />}
                        disabled={Boolean(busy)}
                        onClick={() => onFinalizeOutcome(marketId)}
                      />
                    </>
                  )}

                  {canRefund && (
                    <button
                      type="button"
                      className="btn btn-sm interactive"
                      disabled={Boolean(busy)}
                      onClick={() => onRefundMarket(marketId)}
                    >
                      {busy === "Claim Refund" ? "Refunding…" : "Claim 24h Emergency Refund"}
                    </button>
                  )}
                </>
              ) : (
                <form
                  onSubmit={handleSubmitBet}
                  noValidate
                  style={{ display: "flex", flexDirection: "column", gap: "14px" }}
                >
                  {labels.length === 2 ? (
                    <SlidingSegmented
                      options={[
                        { value: 0, label: labels[0], tone: "long" },
                        { value: 1, label: labels[1], tone: "short" },
                      ]}
                      value={selectedOutcome}
                      onChange={setSelectedOutcome}
                      ariaLabel="Select binary outcome"
                    />
                  ) : (
                    <CustomSelect
                      options={labels.map((lbl, idx) => ({
                        value: idx,
                        label: lbl,
                        meta: `${formatXlm(market.outcome_stakes[idx] ?? 0n, 0)} XLM`,
                      }))}
                      value={selectedOutcome}
                      onChange={setSelectedOutcome}
                      ariaLabel="Select range bucket"
                    />
                  )}

                  <div className={`amount-box ${betError ? "invalid" : ""}`}>
                    <div className="amount-box-top">
                      <label htmlFor="detail-bet-input">Stake</label>
                      <span className="mono">
                        {userXlmBalance !== null ? `Bal ${formatXlm(userXlmBalance, 1)} XLM` : "Auto-funded"}
                      </span>
                    </div>
                    <div className="amount-input-row">
                      <input
                        id="detail-bet-input"
                        type="text"
                        inputMode="decimal"
                        className="amount-input"
                        value={betInput}
                        onChange={(e) => setBetInput(e.target.value)}
                        onBlur={() => setBetTouched(true)}
                        aria-invalid={Boolean(betError)}
                        aria-describedby={betError ? "detail-bet-err" : undefined}
                      />
                      <span className="amount-suffix">XLM</span>
                    </div>
                  </div>

                  {betError && (
                    <div id="detail-bet-err" className="field-error">
                      {betError}
                    </div>
                  )}

                  <div className="preset-row" role="group" aria-label="Quick stake sizes">
                    {["10", "25", "50", "100"].map((v) => (
                      <button
                        key={v}
                        type="button"
                        className="preset-btn interactive"
                        onClick={() => {
                          setBetInput(v);
                          setBetTouched(false);
                        }}
                      >
                        {v} XLM
                      </button>
                    ))}
                  </div>

                  {payoutEstimate && (
                    <div className="payout-callout">
                      <div className="payout-callout-main">
                        <span>Est. Payout</span>
                        <span className="payout-callout-val">
                          <RollingNumber value={payoutEstimate.estReturn.toFixed(2)} splitDecimals={false} /> XLM
                        </span>
                      </div>
                      <div className="row-between mono" style={{ fontSize: "11.5px", color: "var(--ink-secondary)" }}>
                        <span>
                          {payoutEstimate.hasCounterPool
                            ? `${payoutEstimate.mult.toFixed(2)}x (${payoutEstimate.roiPct >= 0 ? "+" : ""}${payoutEstimate.roiPct.toFixed(0)}%) · 1% fee`
                            : "First side · 1% LP fee"}
                        </span>
                        <span>Odds {payoutEstimate.postProb.toFixed(0)}%</span>
                      </div>
                    </div>
                  )}

                  {Boolean(poolConfig?.paused) && (
                    <div className="field-error" role="alert">
                      Protocol betting is temporarily paused.
                    </div>
                  )}

                  <MorphButton
                    type="submit"
                    variant={labels.length === 2 ? (selectedOutcome === 0 ? "long" : "short") : "primary"}
                    size="lg"
                    pending={busy === "Place Bet"}
                    pendingLabel="Placing Bet…"
                    label={`Bet ${parsedBet.ok ? parsedBet.value : 0} XLM on ${labels[selectedOutcome] ?? "Outcome"}`}
                    disabled={
                      Boolean(busy) ||
                      Boolean(poolConfig?.paused) ||
                      !parsedBet.ok ||
                      (userXlmBalance !== null && betStroops > availableSpendStroops)
                    }
                  />
                </form>
              )}
            </div>
            <div className="ticket-tray-footer">
              <span>1% fee to LPs</span>
              <span>100% pool-backed</span>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
};
