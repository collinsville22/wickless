import React, { useEffect, useMemo, useState } from "react";
import { Calendar, CheckCircle2, Clock, Gavel, Plus, ShieldAlert, X } from "lucide-react";
import { ProbabilitySplitBar } from "../charts/ProbabilitySplitBar";
import { RangeHistogram } from "../charts/RangeHistogram";
import { AssetBadge } from "../common/AssetBadge";
import { CustomSelect } from "../ui/CustomSelect";
import { MorphButton } from "../ui/MorphButton";
import { RollingNumber } from "../ui/RollingNumber";
import { SlidingSegmented } from "../ui/SlidingSegmented";
import { SlidingTabs } from "../ui/SlidingTabs";
import { SmoothCollapse } from "../ui/SmoothCollapse";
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
type ExpiryPreset = "90" | "300" | "3600" | "86400" | "custom";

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

const CREATE_KIND_OPTIONS = [
  { value: 0 as const, label: "Up / Down" },
  { value: 1 as const, label: "Price Range" },
  { value: 2 as const, label: "Bonded Event" },
];

const EXPIRY_PRESET_OPTIONS = [
  { value: "90" as const, label: "90s" },
  { value: "300" as const, label: "5m" },
  { value: "3600" as const, label: "1h" },
  { value: "86400" as const, label: "24h" },
  { value: "custom" as const, label: "Date" },
];

function formatInputUsd(spot: number): string {
  if (spot < 0.01) return spot.toFixed(6);
  if (spot < 1) return spot.toFixed(4);
  if (spot < 100) return spot.toFixed(2);
  return spot.toFixed(0);
}

function toDatetimeLocalValue(epochSec: number): string {
  const d = new Date(epochSec * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(
    d.getMinutes()
  )}`;
}

function formatSettlementTimestamp(epochSec: number): string {
  const d = new Date(epochSec * 1000);
  if (Number.isNaN(d.getTime())) return "Invalid date";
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

  const [showCreate, setShowCreate] = useState<boolean>(false);
  const [createKind, setCreateKind] = useState<CreateKind>(0);
  const [createAsset, setCreateAsset] = useState<string>("BTC");
  const [expiryPreset, setExpiryPreset] = useState<ExpiryPreset>("300");
  const [customExpiryLocal, setCustomExpiryLocal] = useState<string>(() =>
    toDatetimeLocalValue(Math.floor(Date.now() / 1000) + 86_400)
  );
  const [strikeUsd, setStrikeUsd] = useState<string>("47000");
  const [rangeThresholdsStr, setRangeThresholdsStr] = useState<string>("45000, 47000, 49000");
  const [eventTitle, setEventTitle] = useState<string>("Will Stellar TVL pass $500M this quarter?");
  const [createTouched, setCreateTouched] = useState<boolean>(false);

  // When switching to Bonded Event creation, default to 24h (or Custom Date) cleanly
  const handleCreateKindChange = (k: CreateKind) => {
    setCreateKind(k);
    setCreateTouched(false);
    if (k === 2 && expiryPreset === "300") {
      setExpiryPreset("86400");
    }
  };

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

  const assetSelectOptions = useMemo(
    () =>
      ORACLE_CATALOG.map((a) => ({
        value: a.symbol,
        label: a.symbol,
        sublabel: a.name,
        meta: quotes[a.symbol] ? formatSmartUsdE7(quotes[a.symbol].median_price_e7) : undefined,
        icon: <AssetBadge symbol={a.symbol} size={20} />,
      })),
    [quotes]
  );

  const filterTabs = useMemo(
    () => [
      { id: "all" as const, label: `All (${predictions.length})` },
      { id: "binary" as const, label: "Up / Down" },
      { id: "range" as const, label: "Ranges" },
      { id: "event" as const, label: "Events" },
    ],
    [predictions.length]
  );

  const totalPoolVolumeXlm = useMemo(
    () => predictions.reduce((acc, p) => acc + p.total_staked_xlm, 0n),
    [predictions]
  );
  const openMarketCount = useMemo(
    () => predictions.filter((p) => !p.resolved).length,
    [predictions]
  );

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
    return { netStake, estReturn, roiPct, mult, postProb, hasCounterPool: counterPool > 0 };
  }, [activeMarket, parsedBet, selectedOutcome]);

  const claimableXlm = useMemo(() => {
    if (!activeMarket || !activeMarket.resolved || !activePosition || activePosition.claimed) return 0n;
    const winIdx = Number(activeMarket.winning_outcome);
    const winPool = activeMarket.outcome_stakes[winIdx] ?? 0n;
    if (winPool === 0n) return activePosition.totalStake;
    const myWinStake = activePosition.stakesByOutcome[winIdx] ?? 0n;
    if (myWinStake <= 0n) return 0n;
    return (myWinStake * activeMarket.total_staked_xlm) / winPool;
  }, [activeMarket, activePosition]);

  const challengeWindowSec = Number(poolConfig?.challenge_window_sec ?? 60n);
  const bondAmountXlm = formatXlm(poolConfig?.bond_amount ?? 500_000_000n, 0);

  // Compute resolved durationSec from either quick preset or exact custom date/time
  const computedDuration = useMemo(() => {
    if (expiryPreset !== "custom") {
      const sec = Number(expiryPreset);
      return { ok: true as const, durationSec: sec, targetEpochSec: nowSec + sec };
    }
    const parsedMs = Date.parse(customExpiryLocal);
    if (Number.isNaN(parsedMs)) {
      return { ok: false as const, error: "Pick a valid settlement date and time." };
    }
    const targetEpochSec = Math.floor(parsedMs / 1000);
    const durationSec = targetEpochSec - nowSec;
    if (durationSec < 60) {
      return { ok: false as const, error: "Settlement time must be at least 1 minute in the future." };
    }
    return { ok: true as const, durationSec, targetEpochSec };
  }, [expiryPreset, customExpiryLocal, nowSec]);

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
    if (!computedDuration.ok) return computedDuration.error;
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
  }, [createTouched, computedDuration, createKind, eventTitle, strikeUsd, parsedRangeThresholds]);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateTouched(true);
    if (!computedDuration.ok) return;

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
        durationSec: computedDuration.durationSec,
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
        durationSec: computedDuration.durationSec,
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
      durationSec: computedDuration.durationSec,
    });
    if (newId !== null) {
      onSelectMarket(newId);
      setShowCreate(false);
      setCreateTouched(false);
    }
  };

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
          <div className="skeleton" style={{ height: "54px" }} />
          <div className="skeleton" style={{ height: "140px" }} />
          <div className="skeleton" style={{ height: "160px" }} />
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
      {/* Left 65% Stage-on-Ground */}
      <div className="stage">
        {/* Editorial Hero Header matching Trade / Earn / PQ Vault */}
        <div className="verdict-head">
          <div>
            <h1 className="verdict-title">
              <span>Predictions</span>
              <span className="tag tag-neutral">{openMarketCount} Open</span>
            </h1>
            <p className="verdict-sub">
              Oracle-settled Up/Down &amp; Price Ranges across 20 live feeds, plus bonded real-world events.
            </p>
          </div>

          <div className="kpi-stack">
            <p className="kpi-value">
              <RollingNumber value={formatXlm(totalPoolVolumeXlm, 2)} unit="XLM pooled" />
            </p>
          </div>
        </div>

        {/* Single-Row Filter Bar + New Market Trigger */}
        <div className="row-between" style={{ alignItems: "flex-end" }}>
          <SlidingTabs
            items={filterTabs}
            value={filter}
            onChange={setFilter}
            ariaLabel="Filter prediction markets"
            variant="underline"
          />
          <button
            type="button"
            className="btn btn-sm interactive"
            data-leading="true"
            aria-expanded={showCreate}
            onClick={() => setShowCreate((v) => !v)}
          >
            {showCreate ? <X size={13} aria-hidden="true" /> : <Plus size={13} aria-hidden="true" />}
            <span>{showCreate ? "Close" : "New Market"}</span>
          </button>
        </div>

        {/* SmoothCollapse New Market Composer (Zero native <select>!) */}
        <SmoothCollapse open={showCreate}>
          <form className="drawer-panel" onSubmit={handleCreateSubmit} noValidate>
            <div className="row-between">
              <strong style={{ fontSize: "14px", fontWeight: 560 }}>Create Market</strong>
              <SlidingSegmented
                options={CREATE_KIND_OPTIONS}
                value={createKind}
                onChange={handleCreateKindChange}
                ariaLabel="Market type"
                size="sm"
              />
            </div>

            <div className="drawer-grid">
              {createKind !== 2 && (
                <div className="field-group">
                  <label className="field-label" htmlFor="pred-asset-trigger">
                    Oracle Asset (20 Live Feeds)
                  </label>
                  <CustomSelect
                    id="pred-asset-trigger"
                    options={assetSelectOptions}
                    value={createAsset}
                    onChange={setCreateAsset}
                    searchable
                    searchPlaceholder="Search BTC, SOL, XAU, EUR…"
                    ariaLabel="Select oracle asset"
                  />
                </div>
              )}

              {createKind === 0 && (
                <div className="field-group">
                  <div className="row-between">
                    <label className="field-label" htmlFor="pred-strike">
                      Strike (USD)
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
                    className="field-input mono"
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
                    className="field-input mono"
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
            </div>

            {/* Expiry Selector: SlidingSegmented Presets + Custom Date & Time Picker */}
            <div className="field-group">
              <div className="row-between">
                <span className="field-label">Settlement Time (On-Chain Expiry)</span>
                {computedDuration.ok && (
                  <span className="mono" style={{ fontSize: "11.5px", color: "var(--ink-muted)" }}>
                    {formatSettlementTimestamp(computedDuration.targetEpochSec)}
                  </span>
                )}
              </div>
              <SlidingSegmented
                options={EXPIRY_PRESET_OPTIONS}
                value={expiryPreset}
                onChange={(next) => {
                  setExpiryPreset(next);
                  setCreateTouched(false);
                }}
                ariaLabel="Market expiry duration"
                size="sm"
              />
              <SmoothCollapse open={expiryPreset === "custom"}>
                <div style={{ paddingTop: "8px" }}>
                  <div className="library-search-row" style={{ padding: "6px 10px" }}>
                    <Calendar size={14} style={{ color: "var(--icon)", flexShrink: 0 }} aria-hidden="true" />
                    <input
                      id="pred-custom-expiry"
                      type="datetime-local"
                      className="library-search-input mono"
                      style={{ fontSize: "13px" }}
                      value={customExpiryLocal}
                      onChange={(e) => setCustomExpiryLocal(e.target.value)}
                      onBlur={() => setCreateTouched(true)}
                      aria-label="Exact settlement date and time"
                    />
                  </div>
                </div>
              </SmoothCollapse>
            </div>

            {createKind === 1 && parsedRangeThresholds && (
              <div className="row-inline" style={{ fontSize: "11.5px" }}>
                <span style={{ color: "var(--ink-muted)" }}>Preview buckets:</span>
                {buildRangeLabels(parsedRangeThresholds, parsedRangeThresholds.length + 1).map((lbl, i) => (
                  <span key={i} className="tag tag-neutral">
                    {lbl}
                  </span>
                ))}
              </div>
            )}

            {parsedCreateError && <div className="field-error">{parsedCreateError}</div>}

            <div className="row-between">
              <span className="prose-note" style={{ fontSize: "12px" }}>
                {createKind === 2
                  ? `Resolves after expiry via ${bondAmountXlm} XLM bond + ${challengeWindowSec}s challenge window.`
                  : "Auto-settles permissionlessly from live Reflector + RedStone median."}
              </span>
              <MorphButton
                type="submit"
                variant="primary"
                size="sm"
                pending={busy === "Create Market"}
                pendingLabel="Creating…"
                label="Create On-Chain"
                disabled={Boolean(busy)}
              />
            </div>
          </form>
        </SmoothCollapse>

        <div className="market-list">
          {filteredMarkets.map((m) => {
            const id = Number(m.id);
            const kind = Number(m.kind);
            const isSelected = Boolean(activeMarket && Number(activeMarket.id) === id);
            const remaining = Number(m.expiry_ts) - nowSec;
            const labels = buildRangeLabels(m.thresholds_e7, Number(m.outcome_count));
            const kindLabel = kind === 0 ? "Up / Down" : kind === 1 ? "Range" : "Event";
            const pos = userPredictionPositions[id];
            const spotQ = kind !== 2 ? quotes[m.asset] : undefined;

            const statusTag = m.resolved ? (
              <span className="tag tag-long">
                Won: {labels[Number(m.winning_outcome)] ?? `#${Number(m.winning_outcome) + 1}`}
              </span>
            ) : m.disputed ? (
              <span className="tag tag-warn">Disputed</span>
            ) : m.proposal_active ? (
              <span className="tag tag-warn">Challenge Open</span>
            ) : remaining <= 0 ? (
              <span className="tag tag-neutral">Settle</span>
            ) : (
              <span className="tag tag-neutral">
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
                      <div className="market-meta mono" style={{ marginTop: "3px" }}>
                        <span>{kindLabel}</span>
                        {spotQ && <span>· {formatSmartUsdE7(spotQ.median_price_e7)}</span>}
                        <span>· {formatXlm(m.total_staked_xlm, 0)} XLM</span>
                        <span>· Ends {formatSettlementTimestamp(Number(m.expiry_ts))}</span>
                        {pos && pos.totalStake > 0n && (
                          <span style={{ color: "var(--ink)", fontWeight: 540 }}>
                            · You {formatXlm(pos.totalStake, 1)} XLM
                          </span>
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
                    spotPriceE7={spotQ?.median_price_e7 ?? null}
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
                  <SmoothCollapse open={isSelected}>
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
                  </SmoothCollapse>
                )}
              </article>
            );
          })}

          {filteredMarkets.length === 0 && (
            <div className="panel">
              <p className="prose-note">
                No markets match this filter yet. Click <strong>New Market</strong> to launch one permissionlessly.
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
                <div className="row-between" style={{ marginBottom: "5px" }}>
                  <span className="tag tag-neutral">#{Number(activeMarket.id)}</span>
                  <span className="mono" style={{ fontSize: "12px", color: "var(--ink-muted)" }}>
                    {activeMarket.resolved
                      ? "Resolved"
                      : activeState.expired
                      ? "Expired"
                      : formatCountdown(activeState.remaining)}
                  </span>
                </div>
                <h3 style={{ margin: 0, fontSize: "15px", fontWeight: 540, lineHeight: 1.35 }}>
                  {activeMarket.title}
                </h3>
              </div>

              {activeMarket.resolved ? (
                <>
                  <div className="kv-list">
                    <div className="kv-row">
                      <span className="kv-label">Winning Outcome</span>
                      <span className="kv-val text-long">
                        {activeLabels[Number(activeMarket.winning_outcome)] ??
                          `#${Number(activeMarket.winning_outcome) + 1}`}
                      </span>
                    </div>
                    {activeMarket.resolved_price_e7 > 0n && (
                      <div className="kv-row">
                        <span className="kv-label">Settlement Price</span>
                        <span className="kv-val mono">
                          {formatSmartUsdE7(activeMarket.resolved_price_e7)}
                        </span>
                      </div>
                    )}
                    <div className="kv-row">
                      <span className="kv-label">Your Claimable Payout</span>
                      <span className={`kv-val mono ${claimableXlm > 0n ? "text-long" : ""}`}>
                        {activePosition?.claimed
                          ? "Claimed ✓"
                          : `${formatXlm(claimableXlm, 2)} XLM`}
                      </span>
                    </div>
                  </div>
                  <MorphButton
                    variant="primary"
                    size="lg"
                    pending={busy === "Claim Payout"}
                    pendingLabel="Claiming…"
                    label={
                      activePosition?.claimed
                        ? "Payout Claimed"
                        : claimableXlm > 0n
                        ? `Claim ${formatXlm(claimableXlm, 2)} XLM`
                        : "Claim Winning Payout"
                    }
                    icon={<CheckCircle2 size={15} aria-hidden="true" />}
                    disabled={
                      Boolean(busy) ||
                      activePosition?.claimed ||
                      (Boolean(activePosition) && claimableXlm <= 0n)
                    }
                    onClick={() => onClaimPayout(Number(activeMarket.id))}
                  />
                </>
              ) : activeState.expired ? (
                <>
                  <p className="prose-note" style={{ fontSize: "13px" }}>
                    Betting closed. Trigger permissionless on-chain settlement below.
                  </p>

                  {activeState.kind !== 2 ? (
                    <MorphButton
                      variant="primary"
                      size="lg"
                      pending={busy === "Resolve Price Market"}
                      pendingLabel="Settling via Oracles…"
                      label="Resolve via Live Oracles"
                      icon={<Gavel size={15} aria-hidden="true" />}
                      disabled={Boolean(busy)}
                      onClick={() => onResolvePrice(Number(activeMarket.id))}
                    />
                  ) : !activeMarket.proposal_active ? (
                    <>
                      <div className="field-group">
                        <span className="field-label">Proposed Winner</span>
                        {activeLabels.length === 2 ? (
                          <SlidingSegmented
                            options={[
                              { value: 0, label: activeLabels[0], tone: "long" },
                              { value: 1, label: activeLabels[1], tone: "short" },
                            ]}
                            value={selectedOutcome}
                            onChange={setSelectedOutcome}
                            ariaLabel="Select proposed winner"
                          />
                        ) : (
                          <CustomSelect
                            options={activeLabels.map((lbl, idx) => ({ value: idx, label: lbl }))}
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
                        label={`Propose (${bondAmountXlm} XLM Bond)`}
                        icon={<Gavel size={15} aria-hidden="true" />}
                        disabled={Boolean(busy)}
                        onClick={() => onProposeOutcome(Number(activeMarket.id), selectedOutcome)}
                      />
                    </>
                  ) : activeMarket.disputed ? (
                    <div className="kv-list">
                      <div className="kv-row">
                        <span className="kv-label">Proposer</span>
                        <span className="kv-val mono">{middleTruncate(activeMarket.proposer, 5, 4)}</span>
                      </div>
                      {activeMarket.challenger && (
                        <div className="kv-row">
                          <span className="kv-label">Challenger</span>
                          <span className="kv-val mono">{middleTruncate(activeMarket.challenger, 5, 4)}</span>
                        </div>
                      )}
                      <p className="prose-note text-warn" style={{ fontSize: "12.5px", marginTop: "8px" }}>
                        Disputed on-chain. Awaits 2-of-3 Post-Quantum ML-DSA-65 referee quorum.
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
                          <span className="kv-label">Challenge Window</span>
                          <span className="kv-val mono text-warn">
                            {formatCountdown(activeState.challengeRemaining)}
                          </span>
                        </div>
                      </div>
                      <MorphButton
                        variant="refusal"
                        size="lg"
                        pending={busy === "Challenge Outcome"}
                        pendingLabel="Submitting Challenge…"
                        label={`Challenge (${bondAmountXlm} XLM Bond)`}
                        icon={<ShieldAlert size={15} aria-hidden="true" />}
                        disabled={Boolean(busy)}
                        onClick={() => onChallengeOutcome(Number(activeMarket.id))}
                      />
                    </>
                  ) : (
                    <MorphButton
                      variant="primary"
                      size="lg"
                      pending={busy === "Finalize Outcome"}
                      pendingLabel="Finalizing…"
                      label="Finalize Unchallenged Outcome"
                      icon={<CheckCircle2 size={15} aria-hidden="true" />}
                      disabled={Boolean(busy)}
                      onClick={() => onFinalizeOutcome(Number(activeMarket.id))}
                    />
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
                <form
                  onSubmit={handleSubmitBet}
                  noValidate
                  style={{ display: "flex", flexDirection: "column", gap: "14px" }}
                >
                  {activeLabels.length === 2 ? (
                    <SlidingSegmented
                      options={[
                        { value: 0, label: activeLabels[0], tone: "long" },
                        { value: 1, label: activeLabels[1], tone: "short" },
                      ]}
                      value={selectedOutcome}
                      onChange={setSelectedOutcome}
                      ariaLabel="Select binary outcome"
                    />
                  ) : (
                    <CustomSelect
                      options={activeLabels.map((lbl, idx) => ({
                        value: idx,
                        label: lbl,
                        meta: `${formatXlm(activeMarket.outcome_stakes[idx] ?? 0n, 0)} XLM`,
                      }))}
                      value={selectedOutcome}
                      onChange={setSelectedOutcome}
                      ariaLabel="Select range bucket"
                    />
                  )}

                  <div className={`amount-box ${betError ? "invalid" : ""}`}>
                    <div className="amount-box-top">
                      <label htmlFor="bet-amount-input">Stake</label>
                      <span className="mono">
                        {userXlmBalance !== null ? `Bal ${formatXlm(userXlmBalance, 1)} XLM` : "Auto-funded"}
                      </span>
                    </div>
                    <div className="amount-input-row">
                      <input
                        id="bet-amount-input"
                        type="text"
                        inputMode="decimal"
                        className="amount-input"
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

                  <div className="kv-list">
                    {activePosition && activePosition.totalStake > 0n && (
                      <div className="kv-row">
                        <span className="kv-label">Your Existing Stake</span>
                        <span className="kv-val mono">{formatXlm(activePosition.totalStake, 2)} XLM</span>
                      </div>
                    )}
                    <div className="kv-row">
                      <span className="kv-label">Settlement</span>
                      <span className="kv-val">
                        {activeState.kind === 2 ? "Bonded + PQ Backstop" : "Reflector + RedStone"}
                      </span>
                    </div>
                  </div>

                  <MorphButton
                    type="submit"
                    variant="primary"
                    size="lg"
                    pending={busy === "Place Bet"}
                    pendingLabel="Submitting Bet…"
                    label={`Stake ${parsedBet.ok ? parsedBet.value : 0} XLM on ${activeLabels[selectedOutcome] ?? "Outcome"}`}
                    disabled={
                      Boolean(busy) ||
                      !parsedBet.ok ||
                      (userXlmBalance !== null && betStroops > availableSpendStroops)
                    }
                  />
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
