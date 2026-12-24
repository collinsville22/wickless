import React, { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Clock, Gavel, Plus, ShieldAlert, X } from "lucide-react";
import { ProbabilitySplitBar } from "../charts/ProbabilitySplitBar";
import { RangeHistogram } from "../charts/RangeHistogram";
import { AssetBadge } from "../common/AssetBadge";
import { ORACLE_CATALOG } from "../../lib/assets";
import {
  buildRangeLabels,
  formatCountdown,
  formatSmartUsdE7,
  formatXlm,
  middleTruncate,
} from "../../lib/format";
import { GAS_BUFFER_STROOPS } from "../../lib/math";
import {
  OracleQuote,
  PoolConfig,
  PredictionMarket,
  readReflectorLastPrice,
  UserPredictionPosition,
} from "../../lib/stellar";
import { parsePositiveDecimal, validateEventTitle } from "../../lib/validators";

type MarketFilter = "all" | "binary" | "range" | "event";
type CreateKind = 0 | 1 | 2;

interface PredictDeskProps {
  loading: boolean;
  selectedMarketId: number;
  onSelectMarket: (marketId: number) => void;
  predictions: PredictionMarket[];
  userPredictionPositions: Record<number, UserPredictionPosition>;
  quotes: Record<string, OracleQuote>;
  poolConfig: PoolConfig | null;
  userXlmBalance: bigint | null;
  nowSec: number;
  busy: string | null;
  onMergeQuotes: (incoming: Record<string, OracleQuote>) => void;
  onBet: (marketId: number, outcome: number, amountXlm: number) => void;
  onCreateMarket: (params: {
    kind: CreateKind;
    asset: string;
    title: string;
    thresholdsE7: bigint[];
    outcomeCount: number;
    durationSec: number;
  }) => Promise<number | null>;
  onResolvePrice: (marketId: number) => void;
  onProposeOutcome: (marketId: number, outcome: number) => void;
  onChallengeOutcome: (marketId: number) => void;
  onFinalizeOutcome: (marketId: number) => void;
  onClaimPayout: (marketId: number) => void;
  onRefundMarket: (marketId: number) => void;
}

const REFUND_GRACE_SEC = 86_400;

function formatInputUsd(spot: number): string {
  if (spot < 0.01) return spot.toFixed(6);
  if (spot < 1) return spot.toFixed(4);
  if (spot < 100) return spot.toFixed(2);
  return spot.toFixed(0);
}

export const PredictDesk: React.FC<PredictDeskProps> = ({
  loading,
  selectedMarketId,
  onSelectMarket,
  predictions,
  userPredictionPositions,
  quotes,
  poolConfig,
  userXlmBalance,
  nowSec,
  busy,
  onMergeQuotes,
  onBet,
  onCreateMarket,
  onResolvePrice,
  onProposeOutcome,
  onChallengeOutcome,
  onFinalizeOutcome,
  onClaimPayout,
  onRefundMarket,
}) => {
  const [filter, setFilter] = useState<MarketFilter>("all");
  const [selectedOutcome, setSelectedOutcome] = useState<number>(0);
  const [betInput, setBetInput] = useState<string>("25");
  const [betTouched, setBetTouched] = useState<boolean>(false);

  // Create market drawer (supports all 20 verified Reflector assets!)
  const [showCreate, setShowCreate] = useState<boolean>(false);
  const [createKind, setCreateKind] = useState<CreateKind>(0);
  const [createAsset, setCreateAsset] = useState<string>("BTC");
  const [createDurationSec, setCreateDurationSec] = useState<number>(300);
  const [strikeUsd, setStrikeUsd] = useState<string>("47000");
  const [rangeThresholdsStr, setRangeThresholdsStr] = useState<string>("45000, 47000, 49000");
  const [eventTitle, setEventTitle] = useState<string>("Will Stellar TVL pass $500M this quarter?");
  const [createTouched, setCreateTouched] = useState<boolean>(false);

  // Ensure live price is loaded whenever user selects any of the 20 assets in New Market drawer
  useEffect(() => {
    if (!showCreate || createKind === 2) return;
    const existing = quotes[createAsset];
    const applySpot = (priceE7: bigint) => {
      const spot = Number(priceE7) / 1e7;
      if (!Number.isFinite(spot) || spot <= 0) return;
      setStrikeUsd(formatInputUsd(spot));
      setRangeThresholdsStr(
        `${formatInputUsd(spot * 0.96)}, ${formatInputUsd(spot)}, ${formatInputUsd(spot * 1.04)}`
      );
    };
    if (existing) {
      applySpot(existing.median_price_e7);
      return;
    }
    let cancelled = false;
    void readReflectorLastPrice(createAsset, poolConfig).then((q) => {
      if (!cancelled && q) {
        onMergeQuotes({ [createAsset]: q });
        applySpot(q.median_price_e7);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [createAsset, showCreate, createKind, quotes, poolConfig, onMergeQuotes]);

  const filteredMarkets = useMemo(() => {
    const list = [...predictions].reverse();
    if (filter === "binary") return list.filter((m) => Number(m.kind) === 0);
    if (filter === "range") return list.filter((m) => Number(m.kind) === 1);
    if (filter === "event") return list.filter((m) => Number(m.kind) === 2);
    return list;
  }, [predictions, filter]);

  useEffect(() => {
    if (filteredMarkets.length > 0 && !filteredMarkets.some((m) => Number(m.id) === selectedMarketId)) {
      onSelectMarket(Number(filteredMarkets[0].id));
      setSelectedOutcome(0);
    }
  }, [filteredMarkets, selectedMarketId, onSelectMarket]);

  const activeMarket = useMemo(
    () => filteredMarkets.find((m) => Number(m.id) === selectedMarketId) ?? filteredMarkets[0] ?? null,
    [filteredMarkets, selectedMarketId]
  );

  const activeLabels = useMemo(() => {
    if (!activeMarket) return [];
    return buildRangeLabels(activeMarket.thresholds_e7, Number(activeMarket.outcome_count));
  }, [activeMarket]);

  useEffect(() => {
    if (activeMarket && selectedOutcome >= Number(activeMarket.outcome_count)) {
      setSelectedOutcome(0);
    }
  }, [activeMarket, selectedOutcome]);

  const activePosition = activeMarket ? userPredictionPositions[Number(activeMarket.id)] : undefined;

  const parsedBet = parsePositiveDecimal(betInput);
  const betStroops = parsedBet.ok ? BigInt(Math.round(parsedBet.value * 10_000_000)) : 0n;
  const availableSpendStroops =
    userXlmBalance !== null && userXlmBalance > GAS_BUFFER_STROOPS
      ? userXlmBalance - GAS_BUFFER_STROOPS
      : 0n;

  const betError = useMemo(() => {
    if (!betTouched) return null;
    if (!parsedBet.ok) return parsedBet.error;
    if (userXlmBalance !== null && betStroops > availableSpendStroops) {
      return `Exceeds spendable balance (${formatXlm(availableSpendStroops, 2)} XLM after 2 XLM reserve).`;
    }
    return null;
  }, [betTouched, parsedBet, userXlmBalance, betStroops, availableSpendStroops]);

  // Live Polymarket/Kalshi Parimutuel Payout Estimator (exact 1% fee per predict.rs)
  const payoutEstimate = useMemo(() => {
    if (!activeMarket || !parsedBet.ok) return null;
    const stakeXlm = parsedBet.value;
    const netStake = stakeXlm * 0.99;
    const prevOutXlm = Number(activeMarket.outcome_stakes[selectedOutcome] ?? 0n) / 1e7;
    const prevTotXlm = Number(activeMarket.total_staked_xlm) / 1e7;
    const newOut = prevOutXlm + netStake;
    const newTot = prevTotXlm + netStake;
    const estReturn = newOut > 0 ? (netStake / newOut) * newTot : netStake;
    const profit = estReturn - stakeXlm;
    const roiPct = stakeXlm > 0 ? (profit / stakeXlm) * 100 : 0;
    const mult = stakeXlm > 0 ? estReturn / stakeXlm : 1;
    const postProb = newTot > 0 ? (newOut / newTot) * 100 : 50;
    const counterPool = prevTotXlm - prevOutXlm;
    return { netStake, estReturn, profit, roiPct, mult, postProb, hasCounterPool: counterPool > 0 };
  }, [activeMarket, parsedBet, selectedOutcome]);

  // Exact claimable payout on resolved market (mirrors predict.rs:536-548)
  const claimableXlm = useMemo(() => {
    if (!activeMarket || !activeMarket.resolved || !activePosition || activePosition.claimed) return 0n;
    const winIdx = Number(activeMarket.winning_outcome);
    const winPool = activeMarket.outcome_stakes[winIdx] ?? 0n;
    if (winPool === 0n) {
      return activePosition.totalStake;
    }
    const myWinStake = activePosition.stakesByOutcome[winIdx] ?? 0n;
    if (myWinStake <= 0n) return 0n;
    return (myWinStake * activeMarket.total_staked_xlm) / winPool;
  }, [activeMarket, activePosition]);

  const challengeWindowSec = Number(poolConfig?.challenge_window_sec ?? 60n);
  const bondAmountXlm = formatXlm(poolConfig?.bond_amount ?? 500_000_000n, 0);

  const handleSubmitBet = (e: React.FormEvent) => {
    e.preventDefault();
    setBetTouched(true);
    if (!activeMarket || !parsedBet.ok) return;
    if (userXlmBalance !== null && betStroops > availableSpendStroops) return;
    onBet(Number(activeMarket.id), selectedOutcome, parsedBet.value);
  };

  const applyRangeTemplate = (spreadPct: number) => {
    const q = quotes[createAsset];
    if (!q) return;
    const spot = Number(q.median_price_e7) / 1e7;
    if (spot <= 0) return;
    setRangeThresholdsStr(
      `${formatInputUsd(spot * (1 - spreadPct))}, ${formatInputUsd(spot)}, ${formatInputUsd(
        spot * (1 + spreadPct)
      )}`
    );
  };

  const applyStrikeOffset = (offsetPct: number) => {
    const q = quotes[createAsset];
    if (!q) return;
    const spot = Number(q.median_price_e7) / 1e7;
    if (spot <= 0) return;
    setStrikeUsd(formatInputUsd(spot * (1 + offsetPct)));
  };

  const parsedRangeThresholds = useMemo(() => {
    const parts = rangeThresholdsStr
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n > 0);
    if (parts.length < 2 || parts.length > 7) return null;
    for (let i = 1; i < parts.length; i++) {
      if (parts[i] <= parts[i - 1]) return null;
    }
    return parts.map((n) => BigInt(Math.round(n * 10_000_000)));
  }, [rangeThresholdsStr]);

  const parsedCreateError = useMemo(() => {
    if (!createTouched) return null;
    if (createKind === 2) {
      const check = validateEventTitle(eventTitle);
      return check.ok ? null : check.error;
    }
    if (createKind === 0) {
      const check = parsePositiveDecimal(strikeUsd);
      return check.ok ? null : "Enter a valid positive USD strike price.";
    }
    if (!parsedRangeThresholds) {
      return "Enter 2 to 7 strictly ascending USD thresholds separated by commas.";
    }
    return null;
  }, [createTouched, createKind, eventTitle, strikeUsd, parsedRangeThresholds]);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateTouched(true);

    if (createKind === 0) {
      const s = parsePositiveDecimal(strikeUsd);
      if (!s.ok) return;
      const strikeE7 = BigInt(Math.round(s.value * 10_000_000));
      const newId = await onCreateMarket({
        kind: 0,
        asset: createAsset,
        title: `${createAsset} above ${formatSmartUsdE7(strikeE7, true)}?`,
        thresholdsE7: [strikeE7],
        outcomeCount: 2,
        durationSec: createDurationSec,
      });
      if (newId !== null) {
        onSelectMarket(newId);
        setShowCreate(false);
        setCreateTouched(false);
      }
      return;
    }

    if (createKind === 1) {
      if (!parsedRangeThresholds) return;
      const newId = await onCreateMarket({
        kind: 1,
        asset: createAsset,
        title: `${createAsset} settlement range (${parsedRangeThresholds.length + 1} buckets)`,
        thresholdsE7: parsedRangeThresholds,
        outcomeCount: parsedRangeThresholds.length + 1,
        durationSec: createDurationSec,
      });
      if (newId !== null) {
        onSelectMarket(newId);
        setShowCreate(false);
        setCreateTouched(false);
      }
      return;
    }

    const titleCheck = validateEventTitle(eventTitle);
    if (!titleCheck.ok) return;
    const newId = await onCreateMarket({
      kind: 2,
      asset: "EVENT",
      title: titleCheck.value,
      thresholdsE7: [],
      outcomeCount: 2,
      durationSec: createDurationSec,
    });
    if (newId !== null) {
      onSelectMarket(newId);
      setShowCreate(false);
      setCreateTouched(false);
    }
  };

  // Exact lifecycle state matching contracts/wickless-pool/src/predict.rs:583
  const activeState = useMemo(() => {
    if (!activeMarket) return null;
    const expiry = Number(activeMarket.expiry_ts);
    const remaining = expiry - nowSec;
    const expired = remaining <= 0;
    const kind = Number(activeMarket.kind);
    const propTs = Number(activeMarket.proposal_ts);
    const challengeRemaining = activeMarket.proposal_active
      ? propTs + challengeWindowSec - nowSec
      : 0;
    const canRefund =
      !activeMarket.resolved && !activeMarket.proposal_active && nowSec >= expiry + REFUND_GRACE_SEC;
    return { expiry, remaining, expired, kind, challengeRemaining, canRefund };
  }, [activeMarket, nowSec, challengeWindowSec]);

  if (loading && predictions.length === 0) {
    return (
      <div className="workbench">
        <div className="stage">
          <div className="skeleton" style={{ height: "44px" }} />
          <div className="skeleton" style={{ height: "160px" }} />
          <div className="skeleton" style={{ height: "180px" }} />
        </div>
        <div className="ticket-col">
          <div className="skeleton" style={{ height: "360px" }} />
        </div>
      </div>
    );
  }

  const createSpotQuote = quotes[createAsset];

  return (
    <div className="workbench">
      {/* Left 65% Market Feed */}
      <div className="stage">
        <div className="row-between">
          <div>
            <h1 className="verdict-title" style={{ fontSize: "19px" }}>
              Permissionless Predictions
            </h1>
            <p className="verdict-sub" style={{ marginTop: "2px" }}>
              Oracle-settled Up/Down &amp; Price Ranges across 20 live feeds plus bonded events. 1% fee flows to LPs.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-primary interactive"
            aria-expanded={showCreate}
            onClick={() => setShowCreate((v) => !v)}
          >
            {showCreate ? <X size={13} aria-hidden="true" /> : <Plus size={13} aria-hidden="true" />}
            <span>{showCreate ? "Close" : "New Market"}</span>
          </button>
        </div>

        <div className="seg-track seg-track-4" role="group" aria-label="Filter prediction markets">
          {(
            [
              ["all", `All (${predictions.length})`],
              ["binary", "Up / Down"],
              ["range", "Price Ranges"],
              ["event", "Bonded Events"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className="seg-btn interactive"
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
            >
              {label}
            </button>
          ))}
        </div>

        {showCreate && (
          <form className="drawer-panel tray-enter" onSubmit={handleCreateSubmit} noValidate>
            <div className="row-between">
              <strong style={{ fontSize: "14px" }}>Launch Permissionless Market</strong>
              <div className="seg-track seg-track-3" role="group" aria-label="Market type">
                <button
                  type="button"
                  className="seg-btn interactive"
                  aria-pressed={createKind === 0}
                  onClick={() => {
                    setCreateKind(0);
                    setCreateTouched(false);
                  }}
                >
                  Up / Down
                </button>
                <button
                  type="button"
                  className="seg-btn interactive"
                  aria-pressed={createKind === 1}
                  onClick={() => {
                    setCreateKind(1);
                    setCreateTouched(false);
                  }}
                >
                  Price Range
                </button>
                <button
                  type="button"
                  className="seg-btn interactive"
                  aria-pressed={createKind === 2}
                  onClick={() => {
                    setCreateKind(2);
                    setCreateTouched(false);
                  }}
                >
                  Bonded Event
                </button>
              </div>
            </div>

            <div className="drawer-grid">
              {createKind !== 2 && (
                <div className="field-group">
                  <label className="field-label" htmlFor="pred-asset">
                    Oracle Asset (20 Live Feeds)
                  </label>
                  <select
                    id="pred-asset"
                    className="field-select"
                    value={createAsset}
                    onChange={(e) => setCreateAsset(e.target.value)}
                  >
                    {ORACLE_CATALOG.map((a) => (
                      <option key={a.symbol} value={a.symbol}>
                        {a.symbol} — {a.name}
                        {quotes[a.symbol] ? ` (${formatSmartUsdE7(quotes[a.symbol].median_price_e7)})` : ""}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {createKind === 0 && (
                <div className="field-group">
                  <div className="row-between">
                    <label className="field-label" htmlFor="pred-strike">
                      Strike Price (USD)
                    </label>
                    {createSpotQuote && (
                      <span className="row-inline" style={{ gap: "4px" }}>
                        {([-0.03, 0, 0.03] as const).map((off) => (
                          <button
                            key={off}
                            type="button"
                            className="preset-btn interactive"
                            style={{ minHeight: "20px", padding: "0 6px", fontSize: "11px" }}
                            onClick={() => applyStrikeOffset(off)}
                          >
                            {off === 0 ? "Spot" : off > 0 ? "+3%" : "-3%"}
                          </button>
                        ))}
                      </span>
                    )}
                  </div>
                  <input
                    id="pred-strike"
                    className="field-input tnum"
                    value={strikeUsd}
                    onChange={(e) => setStrikeUsd(e.target.value)}
                    onBlur={() => setCreateTouched(true)}
                  />
                </div>
              )}

              {createKind === 1 && (
                <div className="field-group">
                  <div className="row-between">
                    <label className="field-label" htmlFor="pred-ranges">
                      Threshold Splits (USD)
                    </label>
                    {createSpotQuote && (
                      <span className="row-inline" style={{ gap: "4px" }}>
                        {(
                          [
                            [0.02, "±2%"],
                            [0.04, "±4%"],
                            [0.08, "±8%"],
                          ] as const
                        ).map(([sp, lbl]) => (
                          <button
                            key={lbl}
                            type="button"
                            className="preset-btn interactive"
                            style={{ minHeight: "20px", padding: "0 6px", fontSize: "11px" }}
                            onClick={() => applyRangeTemplate(sp)}
                          >
                            {lbl}
                          </button>
                        ))}
                      </span>
                    )}
                  </div>
                  <input
                    id="pred-ranges"
                    className="field-input tnum"
                    value={rangeThresholdsStr}
                    onChange={(e) => setRangeThresholdsStr(e.target.value)}
                    onBlur={() => setCreateTouched(true)}
                  />
                </div>
              )}

              {createKind === 2 && (
                <div className="field-group">
                  <label className="field-label" htmlFor="pred-title">
                    Event Question (YES / NO)
                  </label>
                  <input
                    id="pred-title"
                    className="field-input"
                    value={eventTitle}
                    onChange={(e) => setEventTitle(e.target.value)}
                    onBlur={() => setCreateTouched(true)}
                  />
                </div>
              )}

              <div className="field-group">
                <label className="field-label" htmlFor="pred-duration">
                  Expiry Duration
                </label>
                <select
                  id="pred-duration"
                  className="field-select"
                  value={createDurationSec}
                  onChange={(e) => setCreateDurationSec(Number(e.target.value))}
                >
                  <option value={90}>90 seconds (Fast Settlement Test)</option>
                  <option value={300}>5 minutes</option>
                  <option value={3600}>1 hour</option>
                  <option value={86400}>24 hours</option>
                </select>
              </div>
            </div>

            {createKind === 1 && parsedRangeThresholds && (
              <div className="row-inline" style={{ fontSize: "11.5px" }}>
                <span style={{ color: "var(--ink-muted)" }}>Preview buckets:</span>
                {buildRangeLabels(parsedRangeThresholds, parsedRangeThresholds.length + 1).map((lbl, i) => (
                  <span key={i} className="tag tag-neutral tnum">
                    {lbl}
                  </span>
                ))}
              </div>
            )}

            {parsedCreateError && <div className="field-error">{parsedCreateError}</div>}

            <div className="row-between">
              <span className="prose-note" style={{ fontSize: "12.5px" }}>
                {createKind === 2
                  ? `Anyone can propose after expiry with a ${bondAmountXlm} XLM bond + ${challengeWindowSec}s challenge window.`
                  : "Auto-settles permissionlessly from live Stellar Reflector + RedStone median price."}
              </span>
              <button
                type="submit"
                className="btn btn-sm btn-primary interactive"
                disabled={Boolean(busy)}
              >
                {busy === "Create Market" ? "Creating…" : "Create On-Chain"}
              </button>
            </div>
          </form>
        )}

        <div className="market-list">
          {filteredMarkets.map((m) => {
            const id = Number(m.id);
            const kind = Number(m.kind);
            const isSelected = activeMarket && Number(activeMarket.id) === id;
            const remaining = Number(m.expiry_ts) - nowSec;
            const labels = buildRangeLabels(m.thresholds_e7, Number(m.outcome_count));
            const kindLabel = kind === 0 ? "Up / Down" : kind === 1 ? "Price Range" : "Bonded Event";
            const pos = userPredictionPositions[id];

            const statusTag = m.resolved ? (
              <span className="tag tag-long">
                Won: {labels[Number(m.winning_outcome)] ?? `#${Number(m.winning_outcome) + 1}`}
              </span>
            ) : m.disputed ? (
              <span className="tag tag-warn">Disputed (PQ Backstop)</span>
            ) : m.proposal_active ? (
              <span className="tag tag-warn">Proposed · Challenge Open</span>
            ) : remaining <= 0 ? (
              <span className="tag tag-neutral">Ready to Settle</span>
            ) : (
              <span className="tag tag-neutral tnum">
                <Clock size={11} aria-hidden="true" />
                {formatCountdown(remaining)}
              </span>
            );

            const step1 = remaining <= 0 || m.proposal_active || m.resolved ? "done" : "active";
            const step2 = m.proposal_active || m.resolved ? "done" : remaining <= 0 ? "active" : "";
            const step3 = m.disputed
              ? "disputed"
              : m.resolved
              ? "done"
              : m.proposal_active
              ? "active"
              : "";
            const step4 = m.resolved ? "done" : "";

            return (
              <article
                key={id}
                tabIndex={0}
                className={`market-row ${isSelected ? "selected" : ""}`}
                onClick={() => {
                  onSelectMarket(id);
                  setSelectedOutcome(0);
                  setBetTouched(false);
                }}
                onKeyDown={(e) => {
                  if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                    e.preventDefault();
                    onSelectMarket(id);
                    setSelectedOutcome(0);
                    setBetTouched(false);
                  }
                }}
              >
                <div className="market-row-head">
                  <div style={{ display: "flex", gap: "10px", alignItems: "flex-start" }}>
                    {kind !== 2 && <AssetBadge symbol={m.asset} size={24} />}
                    <div>
                      <h2 className="market-question">{m.title}</h2>
                      <div className="market-meta tnum" style={{ marginTop: "4px" }}>
                        <span>{kindLabel}</span>
                        <span>·</span>
                        <span>Pool {formatXlm(m.total_staked_xlm)} XLM</span>
                        {pos && pos.totalStake > 0n && (
                          <>
                            <span>·</span>
                            <span style={{ color: "var(--ink)", fontWeight: 600 }}>
                              Your stake: {formatXlm(pos.totalStake, 2)} XLM
                              {pos.claimed ? " (Claimed)" : ""}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                  {statusTag}
                </div>

                {kind === 1 ? (
                  <RangeHistogram
                    thresholdsE7={m.thresholds_e7}
                    outcomeCount={Number(m.outcome_count)}
                    outcomeStakes={m.outcome_stakes}
                    userStakes={pos?.stakesByOutcome}
                    spotPriceE7={quotes[m.asset]?.median_price_e7 ?? null}
                    selectedOutcome={isSelected ? selectedOutcome : null}
                    winningOutcome={m.resolved ? Number(m.winning_outcome) : null}
                    disabled={m.resolved}
                    onSelectOutcome={(idx) => {
                      onSelectMarket(id);
                      setSelectedOutcome(idx);
                    }}
                  />
                ) : (
                  <ProbabilitySplitBar
                    labels={[labels[0] ?? "YES", labels[1] ?? "NO"]}
                    stakes={[m.outcome_stakes[0] ?? 0n, m.outcome_stakes[1] ?? 0n]}
                    userStakes={pos ? [pos.stakesByOutcome[0] ?? 0n, pos.stakesByOutcome[1] ?? 0n] : undefined}
                    selectedOutcome={isSelected ? selectedOutcome : null}
                    disabled={m.resolved}
                    onSelectOutcome={(idx) => {
                      onSelectMarket(id);
                      setSelectedOutcome(idx);
                    }}
                  />
                )}

                {kind === 2 && (
                  <div className="stepper" aria-label="Bonded event resolution progress">
                    <div className={`step-node ${step1}`}>
                      <div className="step-bar" />
                      <span>1. Betting</span>
                    </div>
                    <div className={`step-node ${step2}`}>
                      <div className="step-bar" />
                      <span>2. Bond ({bondAmountXlm} XLM)</span>
                    </div>
                    <div className={`step-node ${step3}`}>
                      <div className="step-bar" />
                      <span>3. {m.disputed ? "Disputed" : `Challenge (${challengeWindowSec}s)`}</span>
                    </div>
                    <div className={`step-node ${step4}`}>
                      <div className="step-bar" />
                      <span>4. Settled</span>
                    </div>
                  </div>
                )}
              </article>
            );
          })}

          {filteredMarkets.length === 0 && (
            <div className="panel">
              <p className="prose-note">
                No markets match this filter yet. Click <strong>New Market</strong> to launch one permissionlessly on Stellar Testnet.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Right 35% Dimensional Bet & Settlement Ticket */}
      <aside className="ticket-col" aria-label="Prediction order and settlement ticket">
        <div className="ticket-frame">
        {activeMarket && activeState ? (
          <div className="ticket">
            <div>
              <div className="row-between" style={{ marginBottom: "6px" }}>
                <span className="tag tag-neutral">Market #{Number(activeMarket.id)}</span>
                <span className="mono tnum" style={{ fontSize: "12px", color: "var(--ink-muted)" }}>
                  {activeMarket.resolved
                    ? "Resolved"
                    : activeState.expired
                    ? "Expired"
                    : formatCountdown(activeState.remaining)}
                </span>
              </div>
              <h3 style={{ margin: 0, fontSize: "15px", lineHeight: 1.35 }}>{activeMarket.title}</h3>
            </div>

            {activeMarket.resolved ? (
              <>
                <div className="kv-list">
                  <div className="kv-row">
                    <span className="kv-label">Winning Outcome</span>
                    <span className="kv-val text-long">
                      {activeLabels[Number(activeMarket.winning_outcome)] ??
                        `Outcome #${Number(activeMarket.winning_outcome) + 1}`}
                    </span>
                  </div>
                  {activeMarket.resolved_price_e7 > 0n && (
                    <div className="kv-row">
                      <span className="kv-label">Oracle Settlement Price</span>
                      <span className="kv-val tnum">
                        {formatSmartUsdE7(activeMarket.resolved_price_e7)}
                      </span>
                    </div>
                  )}
                  <div className="kv-row">
                    <span className="kv-label">Total Prize Pool</span>
                    <span className="kv-val tnum">{formatXlm(activeMarket.total_staked_xlm)} XLM</span>
                  </div>
                  <div className="kv-row">
                    <span className="kv-label">Your Claimable Payout</span>
                    <span className={`kv-val tnum ${claimableXlm > 0n ? "text-long" : ""}`}>
                      {activePosition?.claimed
                        ? "Already Claimed ✓"
                        : claimableXlm > 0n
                        ? `${formatXlm(claimableXlm, 2)} XLM`
                        : "0.00 XLM"}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-lg btn-long interactive"
                  disabled={Boolean(busy) || activePosition?.claimed || (Boolean(activePosition) && claimableXlm <= 0n)}
                  onClick={() => onClaimPayout(Number(activeMarket.id))}
                >
                  <CheckCircle2 size={16} aria-hidden="true" />
                  {busy === "Claim Payout"
                    ? "Claiming…"
                    : activePosition?.claimed
                    ? "Payout Claimed"
                    : claimableXlm > 0n
                    ? `Claim ${formatXlm(claimableXlm, 2)} XLM`
                    : "Claim Winning Payout"}
                </button>
              </>
            ) : activeState.expired ? (
              <>
                <p className="prose-note" style={{ fontSize: "13px" }}>
                  Betting has closed for this round. Anyone can permissionlessly trigger on-chain settlement below.
                </p>

                {activeState.kind !== 2 ? (
                  <button
                    type="button"
                    className="btn btn-lg btn-primary interactive"
                    disabled={Boolean(busy)}
                    onClick={() => onResolvePrice(Number(activeMarket.id))}
                  >
                    <Gavel size={15} aria-hidden="true" />
                    {busy === "Resolve Price Market" ? "Settling via Oracles…" : "Resolve via Live Oracles"}
                  </button>
                ) : !activeMarket.proposal_active ? (
                  <>
                    <div className="field-group">
                      <label className="field-label" htmlFor="propose-outcome-select">
                        Proposed Winning Outcome
                      </label>
                      <select
                        id="propose-outcome-select"
                        className="field-select"
                        value={selectedOutcome}
                        onChange={(e) => setSelectedOutcome(Number(e.target.value))}
                      >
                        {activeLabels.map((lbl, idx) => (
                          <option key={idx} value={idx}>
                            {lbl}
                          </option>
                        ))}
                      </select>
                    </div>
                    <button
                      type="button"
                      className="btn btn-lg btn-primary interactive"
                      disabled={Boolean(busy)}
                      onClick={() => onProposeOutcome(Number(activeMarket.id), selectedOutcome)}
                    >
                      <Gavel size={15} aria-hidden="true" />
                      {busy === "Propose Outcome"
                        ? "Posting Bond…"
                        : `Propose Outcome (${bondAmountXlm} XLM Bond)`}
                    </button>
                  </>
                ) : activeMarket.disputed ? (
                  <div className="kv-list">
                    <div className="kv-row">
                      <span className="kv-label">Proposer</span>
                      <span className="kv-val mono">
                        {middleTruncate(activeMarket.proposer, 5, 4)} ({formatXlm(activeMarket.proposer_bond, 0)} XLM)
                      </span>
                    </div>
                    {activeMarket.challenger && (
                      <div className="kv-row">
                        <span className="kv-label">Challenger</span>
                        <span className="kv-val mono">
                          {middleTruncate(activeMarket.challenger, 5, 4)} (
                          {formatXlm(activeMarket.challenger_bond ?? 0n, 0)} XLM)
                        </span>
                      </div>
                    )}
                    <p className="prose-note" style={{ fontSize: "12.5px", color: "var(--warn)", marginTop: "8px" }}>
                      Disputed on-chain. Awaits 2-of-3 Post-Quantum ML-DSA-65 referee arbitration (`resolve_dispute_pq`).
                    </p>
                  </div>
                ) : activeState.challengeRemaining > 0 ? (
                  <>
                    <div className="kv-list">
                      <div className="kv-row">
                        <span className="kv-label">Proposed Outcome</span>
                        <span className="kv-val">
                          {activeLabels[Number(activeMarket.proposed_outcome)] ??
                            `#${Number(activeMarket.proposed_outcome) + 1}`}
                        </span>
                      </div>
                      <div className="kv-row">
                        <span className="kv-label">Proposer</span>
                        <span className="kv-val mono">
                          {middleTruncate(activeMarket.proposer, 5, 4)} ({formatXlm(activeMarket.proposer_bond, 0)} XLM)
                        </span>
                      </div>
                      <div className="kv-row">
                        <span className="kv-label">Challenge Window Left</span>
                        <span className="kv-val tnum text-warn">
                          {formatCountdown(activeState.challengeRemaining)}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-lg btn-refusal interactive"
                      disabled={Boolean(busy)}
                      onClick={() => onChallengeOutcome(Number(activeMarket.id))}
                    >
                      <ShieldAlert size={15} aria-hidden="true" />
                      {busy === "Challenge Outcome"
                        ? "Submitting Challenge…"
                        : `Challenge Proposal (${bondAmountXlm} XLM Bond)`}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="btn btn-lg btn-long interactive"
                    disabled={Boolean(busy)}
                    onClick={() => onFinalizeOutcome(Number(activeMarket.id))}
                  >
                    <CheckCircle2 size={15} aria-hidden="true" />
                    {busy === "Finalize Outcome" ? "Finalizing…" : "Finalize Unchallenged Outcome"}
                  </button>
                )}

                {activeState.canRefund && (
                  <button
                    type="button"
                    className="btn btn-sm interactive"
                    disabled={Boolean(busy)}
                    onClick={() => onRefundMarket(Number(activeMarket.id))}
                  >
                    {busy === "Claim Refund" ? "Refunding…" : "Claim 24h Emergency Refund"}
                  </button>
                )}
              </>
            ) : (
              <form onSubmit={handleSubmitBet} noValidate style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
                {/* Tactile Outcome Picker */}
                <div className="field-group">
                  <span className="field-label">Select Outcome</span>
                  {activeLabels.length === 2 ? (
                    <div className="seg-track" role="group" aria-label="Select binary outcome">
                      {activeLabels.map((lbl, idx) => (
                        <button
                          key={idx}
                          type="button"
                          className={`seg-btn interactive ${idx === 0 ? "seg-long" : "seg-short"}`}
                          aria-pressed={selectedOutcome === idx}
                          onClick={() => setSelectedOutcome(idx)}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px" }}>
                      {activeLabels.map((lbl, idx) => (
                        <button
                          key={idx}
                          type="button"
                          className={`btn btn-sm interactive tnum ${selectedOutcome === idx ? "btn-primary" : ""}`}
                          aria-pressed={selectedOutcome === idx}
                          onClick={() => setSelectedOutcome(idx)}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className={`amount-box ${betError ? "invalid" : ""}`}>
                  <div className="amount-box-top">
                    <label htmlFor="bet-amount-input">Stake Amount</label>
                    <span className="tnum">
                      {userXlmBalance !== null ? `Wallet: ${formatXlm(userXlmBalance, 1)} XLM` : "Auto-funded on click"}
                    </span>
                  </div>
                  <div className="amount-input-row">
                    <input
                      id="bet-amount-input"
                      type="text"
                      inputMode="decimal"
                      className="amount-input tnum"
                      value={betInput}
                      onChange={(e) => setBetInput(e.target.value)}
                      onBlur={() => setBetTouched(true)}
                      aria-invalid={Boolean(betError)}
                      aria-describedby={betError ? "bet-amount-err" : undefined}
                    />
                    <span className="amount-suffix">XLM</span>
                  </div>
                </div>

                {betError && (
                  <div id="bet-amount-err" className="field-error">
                    {betError}
                  </div>
                )}

                <div className="preset-row" role="group" aria-label="Quick stake sizes">
                  {["10", "25", "50", "100"].map((v) => (
                    <button
                      key={v}
                      type="button"
                      className="preset-btn interactive tnum"
                      onClick={() => {
                        setBetInput(v);
                        setBetTouched(false);
                      }}
                    >
                      {v} XLM
                    </button>
                  ))}
                </div>

                {/* Live Polymarket/Kalshi Parimutuel Payout Callout */}
                {payoutEstimate && (
                  <div className="payout-callout">
                    <div className="payout-callout-main">
                      <span>Est. Payout if {activeLabels[selectedOutcome]} wins</span>
                      <span className="payout-callout-val tnum">
                        {payoutEstimate.estReturn.toFixed(2)} XLM
                      </span>
                    </div>
                    <div className="row-between tnum" style={{ fontSize: "12px", color: "var(--ink-secondary)" }}>
                      <span>
                        {payoutEstimate.hasCounterPool
                          ? `${payoutEstimate.mult.toFixed(2)}x (${payoutEstimate.roiPct >= 0 ? "+" : ""}${payoutEstimate.roiPct.toFixed(1)}%)`
                          : "First side — payout scales as counter-stakes join"}
                      </span>
                      <span>Odds after bet: {payoutEstimate.postProb.toFixed(1)}%</span>
                    </div>
                  </div>
                )}

                <div className="kv-list">
                  <div className="kv-row">
                    <span className="kv-label">Net Stake (after 1% LP fee)</span>
                    <span className="kv-val tnum">
                      {payoutEstimate ? `${payoutEstimate.netStake.toFixed(2)} XLM` : "—"}
                    </span>
                  </div>
                  {activePosition && activePosition.totalStake > 0n && (
                    <div className="kv-row">
                      <span className="kv-label">Your Existing Stake</span>
                      <span className="kv-val tnum">{formatXlm(activePosition.totalStake, 2)} XLM</span>
                    </div>
                  )}
                  <div className="kv-row">
                    <span className="kv-label">Settlement Source</span>
                    <span className="kv-val">
                      {activeState.kind === 2 ? "Optimistic Bonded + PQ Backstop" : "Reflector + RedStone Median"}
                    </span>
                  </div>
                </div>

                <button
                  type="submit"
                  className="btn btn-lg btn-primary interactive"
                  disabled={
                    Boolean(busy) ||
                    !parsedBet.ok ||
                    (userXlmBalance !== null && betStroops > availableSpendStroops)
                  }
                >
                  {busy === "Place Bet"
                    ? "Submitting Bet…"
                    : `Stake ${parsedBet.ok ? parsedBet.value : 0} XLM on ${activeLabels[selectedOutcome] ?? "Outcome"}`}
                </button>
              </form>
            )}
          </div>
        ) : (
          <div className="ticket">
            <p className="prose-note">Select a market from the list to stake or settle.</p>
          </div>
        )}
        <div className="ticket-tray-footer">
          <span>1.0% fee → Shared Earn Pool</span>
          <span>0-stroop conservation</span>
        </div>
        </div>
      </aside>
    </div>
  );
};
