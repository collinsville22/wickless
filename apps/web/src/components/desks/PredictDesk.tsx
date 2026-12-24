import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Calendar, Clock, Gavel, Plus } from "lucide-react";
import { ProbabilitySplitBar } from "../charts/ProbabilitySplitBar";
import { RangeHistogram } from "../charts/RangeHistogram";
import { AssetBadge } from "../common/AssetBadge";
import { CustomSelect } from "../ui/CustomSelect";
import { MorphButton } from "../ui/MorphButton";
import { RollingNumber } from "../ui/RollingNumber";
import { SlidingSegmented } from "../ui/SlidingSegmented";
import { SlidingTabs } from "../ui/SlidingTabs";
import { SmoothCollapse } from "../ui/SmoothCollapse";
import { PredictMarketDetail } from "./PredictMarketDetail";
import { getAssetMeta, ORACLE_CATALOG } from "../../lib/assets";
import {
  buildRangeLabels,
  formatCountdown,
  formatSmartUsdE7,
  formatXlm,
} from "../../lib/format";
import {
  OracleQuote,
  PoolConfig,
  PredictionMarket,
  readReflectorLastPrice,
  UserPredictionPosition,
} from "../../lib/stellar";
import { parsePositiveDecimal, validateEventTitle } from "../../lib/validators";

type MarketFilter = "all" | "binary" | "range" | "event" | "settle";
type CreateKind = 0 | 1 | 2;
type ExpiryPreset = "90" | "300" | "3600" | "86400" | "custom";

interface PredictDeskProps {
  loading: boolean;
  contractId: string;
  nativeTokenId: string;
  activeMarketId: number | null;
  overlayOpen?: boolean;
  onOpenMarket: (marketId: number | null) => void;
  predictions: PredictionMarket[];
  userPredictionPositions: Record<number, UserPredictionPosition>;
  quotes: Record<string, OracleQuote>;
  poolConfig: PoolConfig | null;
  userXlmBalance: bigint | null;
  nowSec: number;
  lastSyncedAt: number | null;
  busy: string | null;
  onMergeQuotes: (incoming: Record<string, OracleQuote>) => void;
  onBet: (marketId: number, outcome: number, amountStroops: bigint) => void;
  onCreateMarket: (params: {
    kind: CreateKind;
    asset: string;
    title: string;
    thresholdsE7: bigint[];
    outcomeCount: number;
    durationSec: number;
    exactExpiryTs?: number;
  }) => Promise<number | null>;
  onResolvePrice: (marketId: number) => void;
  onProposeOutcome: (marketId: number, outcome: number) => void;
  onChallengeOutcome: (marketId: number) => void;
  onFinalizeOutcome: (marketId: number) => void;
  onClaimPayout: (marketId: number) => void;
  onRefundMarket: (marketId: number) => void;
}

const REFUND_GRACE_SEC = 86_400;
const MAX_DURATION_SEC = 365 * 86_400 * 5;

const CREATE_KIND_OPTIONS = [
  { value: 0 as const, label: "Up / Down" },
  { value: 1 as const, label: "Price Range" },
  { value: 2 as const, label: "Event" },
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
  contractId,
  nativeTokenId,
  activeMarketId,
  overlayOpen = false,
  onOpenMarket,
  predictions,
  userPredictionPositions,
  quotes,
  poolConfig,
  userXlmBalance,
  nowSec,
  lastSyncedAt,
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
  const [preselectOutcome, setPreselectOutcome] = useState<number>(0);

  // Create market drawer
  const [showCreate, setShowCreate] = useState<boolean>(false);
  const [createKind, setCreateKind] = useState<CreateKind>(0);
  const [createAsset, setCreateAsset] = useState<string>("BTC");
  const [expiryPreset, setExpiryPreset] = useState<ExpiryPreset>("300");
  const [customExpiryLocal, setCustomExpiryLocal] = useState<string>(() =>
    toDatetimeLocalValue(Math.floor(Date.now() / 1000) + 86_400)
  );
  const [strikeUsd, setStrikeUsd] = useState<string>("");
  const [rangeThresholdsStr, setRangeThresholdsStr] = useState<string>("");
  const [eventTitle, setEventTitle] = useState<string>("");
  const [createTouched, setCreateTouched] = useState<boolean>(false);

  const autoFilledKeyRef = useRef<string>("");
  const userEditedRef = useRef<boolean>(false);

  const handleCreateKindChange = (k: CreateKind) => {
    setCreateKind(k);
    setCreateTouched(false);
    if (k === 2 && expiryPreset === "300") {
      setExpiryPreset("86400");
    }
  };

  const handleCreateAssetChange = (nextAsset: string) => {
    if (nextAsset === createAsset) return;
    setCreateAsset(nextAsset);
    setStrikeUsd("");
    setRangeThresholdsStr("");
    setCreateTouched(false);
    userEditedRef.current = false;
    autoFilledKeyRef.current = "";
  };

  useEffect(() => {
    if (!showCreate || createKind === 2) {
      if (!showCreate) {
        autoFilledKeyRef.current = "";
        userEditedRef.current = false;
      }
      return;
    }
    if (autoFilledKeyRef.current === createAsset || userEditedRef.current) return;

    const existing = quotes[createAsset];
    const applySpot = (priceE7: bigint) => {
      if (userEditedRef.current) return;
      const spot = Number(priceE7) / 1e7;
      if (!Number.isFinite(spot) || spot <= 0) return;
      autoFilledKeyRef.current = createAsset;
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

  const isRefundMode = (m: PredictionMarket) => {
    if (m.resolved) return false;
    if (m.cancelled) return true;
    const expiry = Number(m.expiry_ts);
    const propTs = Number(m.proposal_ts);
    return (
      (!m.proposal_active && nowSec >= expiry + REFUND_GRACE_SEC) ||
      (m.disputed && nowSec >= propTs + REFUND_GRACE_SEC)
    );
  };

  const isSettleReady = (m: PredictionMarket) => {
    const pos = userPredictionPositions[Number(m.id)];
    if (isRefundMode(m)) {
      return Boolean(pos && !pos.claimed && pos.totalStake > 0n);
    }
    const expired = Number(m.expiry_ts) <= nowSec;
    if (!m.resolved && expired) return true;
    if (m.resolved) {
      if (!pos || pos.claimed || pos.totalStake <= 0n) return false;
      const winIdx = Number(m.winning_outcome);
      const winStake = pos.stakesByOutcome[winIdx] ?? 0n;
      const winPool = m.outcome_stakes[winIdx] ?? 0n;
      return winStake > 0n || winPool === 0n;
    }
    return false;
  };

  const settleReadyCount = useMemo(
    () => predictions.filter(isSettleReady).length,
    [predictions, nowSec, userPredictionPositions]
  );

  const filterTabs = useMemo(
    () => [
      { id: "all" as const, label: `All (${predictions.length})` },
      { id: "binary" as const, label: "Up / Down" },
      { id: "range" as const, label: "Ranges" },
      { id: "event" as const, label: "Events" },
      {
        id: "settle" as const,
        label: settleReadyCount > 0 ? `Settle (${settleReadyCount})` : "Settled",
      },
    ],
    [predictions.length, settleReadyCount]
  );

  const totalPoolVolumeXlm = useMemo(
    () => predictions.reduce((acc, p) => acc + p.total_staked_xlm, 0n),
    [predictions]
  );

  const filteredMarkets = useMemo(() => {
    const list = [...predictions].reverse();
    if (filter === "binary") return list.filter((m) => Number(m.kind) === 0);
    if (filter === "range") return list.filter((m) => Number(m.kind) === 1);
    if (filter === "event") return list.filter((m) => Number(m.kind) === 2);
    if (filter === "settle") {
      return settleReadyCount > 0
        ? list.filter((m) => isSettleReady(m))
        : list.filter((m) => m.resolved || isRefundMode(m));
    }
    return list;
  }, [predictions, filter, nowSec, userPredictionPositions, settleReadyCount]);

  // If a specific individual market is open (?tab=predict&market=ID), render its Dedicated Dashboard!
  const activeMarket = useMemo(
    () =>
      activeMarketId !== null
        ? predictions.find((m) => Number(m.id) === activeMarketId) ?? null
        : null,
    [predictions, activeMarketId]
  );

  useEffect(() => {
    if (!loading && lastSyncedAt !== null && activeMarketId !== null && !activeMarket) {
      onOpenMarket(null);
    }
  }, [loading, lastSyncedAt, activeMarketId, activeMarket, onOpenMarket]);

  const challengeWindowSec = poolConfig ? Number(poolConfig.challenge_window_sec) : null;
  const bondAmountXlm = poolConfig ? formatXlm(poolConfig.bond_amount, 0) : null;
  const minExpiryMinute = Math.ceil((nowSec + 60) / 60) * 60;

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
    if (durationSec > MAX_DURATION_SEC) {
      return { ok: false as const, error: "Settlement time must be within 5 years." };
    }
    return { ok: true as const, durationSec, targetEpochSec };
  }, [expiryPreset, customExpiryLocal, nowSec]);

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
    const tokens = rangeThresholdsStr
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    if (tokens.length < 2 || tokens.length > 7) return null;
    const vals: bigint[] = [];
    for (const tok of tokens) {
      const parsed = parsePositiveDecimal(tok);
      if (!parsed.ok || parsed.stroops <= 0n) return null;
      vals.push(parsed.stroops);
    }
    for (let i = 1; i < vals.length; i++) {
      if (vals[i] <= vals[i - 1]) return null;
    }
    return vals;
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
    if (Boolean(poolConfig?.paused) || !computedDuration.ok) return;
    const exactExpiryTs = expiryPreset === "custom" ? computedDuration.targetEpochSec : undefined;

    if (createKind === 0) {
      const s = parsePositiveDecimal(strikeUsd);
      if (!s.ok) return;
      const strikeE7 = s.stroops;
      const newId = await onCreateMarket({
        kind: 0,
        asset: createAsset,
        title: `${createAsset} above ${formatSmartUsdE7(strikeE7, true)}?`,
        thresholdsE7: [strikeE7],
        outcomeCount: 2,
        durationSec: computedDuration.durationSec,
        exactExpiryTs,
      });
      if (typeof newId === "number" && Number.isFinite(newId)) {
        setShowCreate(false);
        setCreateTouched(false);
        setPreselectOutcome(0);
        onOpenMarket(newId);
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
        exactExpiryTs,
      });
      if (typeof newId === "number" && Number.isFinite(newId)) {
        setShowCreate(false);
        setCreateTouched(false);
        setPreselectOutcome(0);
        onOpenMarket(newId);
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
      exactExpiryTs,
    });
    if (typeof newId === "number" && Number.isFinite(newId)) {
      setShowCreate(false);
      setCreateTouched(false);
      setPreselectOutcome(0);
      onOpenMarket(newId);
    }
  };

  if (activeMarketId !== null && loading && predictions.length === 0) {
    return (
      <div className="workbench">
        <div className="stage">
          <div className="skeleton" style={{ height: "280px" }} />
          <div className="skeleton" style={{ height: "180px" }} />
        </div>
        <div className="ticket-col">
          <div className="skeleton" style={{ height: "340px" }} />
        </div>
      </div>
    );
  }

  if (activeMarket) {
    return (
      <div className="stage-swap">
        <PredictMarketDetail
          key={Number(activeMarket.id)}
          contractId={contractId}
          nativeTokenId={nativeTokenId}
          market={activeMarket}
          userPosition={userPredictionPositions[Number(activeMarket.id)]}
          quote={Number(activeMarket.kind) !== 2 ? quotes[activeMarket.asset] : undefined}
          poolConfig={poolConfig}
          userXlmBalance={userXlmBalance}
          nowSec={nowSec}
          lastSyncedAt={lastSyncedAt}
          overlayOpen={overlayOpen}
          busy={busy}
          initialOutcome={preselectOutcome}
          onBack={() => onOpenMarket(null)}
          onBet={onBet}
          onResolvePrice={onResolvePrice}
          onProposeOutcome={onProposeOutcome}
          onChallengeOutcome={onChallengeOutcome}
          onFinalizeOutcome={onFinalizeOutcome}
          onClaimPayout={onClaimPayout}
          onRefundMarket={onRefundMarket}
        />
      </div>
    );
  }

  if (loading && predictions.length === 0) {
    return (
      <div className="stage">
        <div className="skeleton" style={{ height: "54px" }} />
        <div className="market-grid">
          <div className="skeleton" style={{ height: "190px" }} />
          <div className="skeleton" style={{ height: "190px" }} />
          <div className="skeleton" style={{ height: "190px" }} />
          <div className="skeleton" style={{ height: "190px" }} />
        </div>
      </div>
    );
  }

  const createSpotQuote = quotes[createAsset];

  return (
    <div className="stage">
      {/* Editorial Hero Header */}
      <div className="verdict-head">
        <div>
          <h1 className="verdict-title">
            <span>Predictions</span>
            {settleReadyCount > 0 && (
              <span className="tag tag-warn">{settleReadyCount} Ready to Settle</span>
            )}
          </h1>
        </div>

        <div className="kpi-stack">
          <p className="kpi-value">
            <RollingNumber value={formatXlm(totalPoolVolumeXlm, 2)} unit="XLM volume" />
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
          className="btn btn-sm btn-primary interactive"
          data-leading="true"
          aria-expanded={showCreate}
          onClick={() => setShowCreate((v) => !v)}
        >
          <Plus
            size={13}
            style={{
              transform: showCreate ? "rotate(45deg)" : "none",
              transition: "transform 200ms var(--ease-out)",
            }}
            aria-hidden="true"
          />
          <span>{showCreate ? "Close" : "New Market"}</span>
        </button>
      </div>

      {/* SmoothCollapse New Market Composer */}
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
                  Asset
                </label>
                <CustomSelect
                  id="pred-asset-trigger"
                  options={assetSelectOptions}
                  value={createAsset}
                  onChange={handleCreateAssetChange}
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
                    Target Price (USD)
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
                  placeholder={createSpotQuote ? formatInputUsd(Number(createSpotQuote.median_price_e7) / 1e7) : "Enter USD price…"}
                  onChange={(e) => {
                    userEditedRef.current = true;
                    setStrikeUsd(e.target.value);
                  }}
                  onBlur={() => setCreateTouched(true)}
                />
              </div>
            )}

            {createKind === 1 && (
              <div className="field-group">
                <div className="row-between">
                  <label className="field-label" htmlFor="pred-ranges">
                    Price Splits (USD)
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
                  placeholder="e.g. 45000, 47000, 49000"
                  onChange={(e) => {
                    userEditedRef.current = true;
                    setRangeThresholdsStr(e.target.value);
                  }}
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
                  placeholder="Will Stellar TVL pass $500M this quarter?"
                  onChange={(e) => setEventTitle(e.target.value)}
                  onBlur={() => setCreateTouched(true)}
                />
              </div>
            )}
          </div>

          <div className="field-group">
            <div className="row-between">
              <span className="field-label">Closes At</span>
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
                if (next === "custom") {
                  const parsedMs = Date.parse(customExpiryLocal);
                  if (Number.isNaN(parsedMs) || Math.floor(parsedMs / 1000) < nowSec + 120) {
                    setCustomExpiryLocal(toDatetimeLocalValue(nowSec + 86_400));
                  }
                }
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
                    min={toDatetimeLocalValue(minExpiryMinute)}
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
              <span style={{ color: "var(--ink-muted)" }}>Ranges:</span>
              {buildRangeLabels(parsedRangeThresholds, parsedRangeThresholds.length + 1).map((lbl, i) => (
                <span key={i} className="tag tag-neutral">
                  {lbl}
                </span>
              ))}
            </div>
          )}

          {Boolean(poolConfig?.paused) && (
            <div className="field-error" role="alert">
              Protocol market creation is temporarily paused.
            </div>
          )}

          {parsedCreateError && <div className="field-error">{parsedCreateError}</div>}

          <div className="row-between">
            <span className="prose-note" style={{ fontSize: "12px" }}>
              {createKind === 2
                ? bondAmountXlm && challengeWindowSec !== null
                  ? `Resolves via ${bondAmountXlm} XLM bond + ${challengeWindowSec}s dispute window.`
                  : "Resolves via open bonded proposal + dispute window."
                : getAssetMeta(createAsset).hasRedstone
                ? "Auto-settles permissionlessly from live Reflector + RedStone 2-source median."
                : "Auto-settles permissionlessly from live Reflector SEP-40 oracle."}
            </span>
            <MorphButton
              type="submit"
              variant="primary"
              size="sm"
              pending={busy === "Create Market"}
              pendingLabel="Creating…"
              label="Create On-Chain"
              disabled={Boolean(busy) || Boolean(poolConfig?.paused)}
            />
          </div>
        </form>
      </SmoothCollapse>

      {/* 2-Column Market Directory Grid */}
      <div className="market-grid">
        {filteredMarkets.map((m) => {
          const id = Number(m.id);
          const kind = Number(m.kind);
          const remaining = Number(m.expiry_ts) - nowSec;
          const expired = remaining <= 0;
          const refundMode = isRefundMode(m);
          const labels = buildRangeLabels(m.thresholds_e7, Number(m.outcome_count));
          const kindLabel = kind === 0 ? "Up / Down" : kind === 1 ? "Range" : "Event";
          const pos = userPredictionPositions[id];
          const spotQ = kind !== 2 ? quotes[m.asset] : undefined;

          const strikeDistPct =
            kind === 0 && spotQ && m.thresholds_e7.length === 1 && m.thresholds_e7[0] > 0n
              ? ((Number(spotQ.median_price_e7) - Number(m.thresholds_e7[0])) /
                  Number(m.thresholds_e7[0])) *
                100
              : null;

          const statusTag = m.resolved ? (
            <span className="tag tag-long">
              Won: {labels[Number(m.winning_outcome)] ?? `#${Number(m.winning_outcome) + 1}`}
            </span>
          ) : refundMode ? (
            <span className="tag tag-short">Refund Mode</span>
          ) : m.disputed ? (
            <span className="tag tag-warn">Disputed</span>
          ) : m.proposal_active ? (
            <span className="tag tag-warn">Dispute Open</span>
          ) : expired ? (
            <span className="tag tag-warn">Settle Now</span>
          ) : (
            <span className="tag tag-neutral">
              <Clock size={11} aria-hidden="true" />
              {formatCountdown(remaining)}
            </span>
          );

          return (
            <article
              key={id}
              tabIndex={0}
              className="market-card"
              onClick={() => {
                setPreselectOutcome(0);
                onOpenMarket(id);
              }}
              onKeyDown={(e) => {
                if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
                  e.preventDefault();
                  setPreselectOutcome(0);
                  onOpenMarket(id);
                }
              }}
            >
              <div className="market-row-head">
                <div style={{ display: "flex", gap: "10px", alignItems: "flex-start", minWidth: 0, flex: 1 }}>
                  {kind !== 2 && <AssetBadge symbol={m.asset} size={24} />}
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <h2 className="market-question">{m.title}</h2>
                    <div className="market-meta mono" style={{ marginTop: "3px" }}>
                      <span>{kindLabel}</span>
                      {spotQ && <span>· {formatSmartUsdE7(spotQ.median_price_e7)}</span>}
                      {strikeDistPct !== null && (
                        <span className={strikeDistPct >= 0 ? "text-long" : "text-short"}>
                          ({strikeDistPct >= 0 ? "+" : ""}
                          {strikeDistPct.toFixed(2)}%)
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                {statusTag}
              </div>

              {kind === 1 || Number(m.outcome_count) > 2 ? (
                <RangeHistogram
                  thresholdsE7={m.thresholds_e7}
                  outcomeCount={Number(m.outcome_count)}
                  outcomeStakes={m.outcome_stakes}
                  userStakes={pos?.stakesByOutcome}
                  spotPriceE7={spotQ?.median_price_e7 ?? null}
                  selectedOutcome={null}
                  winningOutcome={m.resolved ? Number(m.winning_outcome) : null}
                  disabled={false}
                  onSelectOutcome={(idx) => {
                    setPreselectOutcome(idx);
                    onOpenMarket(id);
                  }}
                />
              ) : (
                <ProbabilitySplitBar
                  labels={[labels[0] ?? "YES", labels[1] ?? "NO"]}
                  stakes={[m.outcome_stakes[0] ?? 0n, m.outcome_stakes[1] ?? 0n]}
                  userStakes={pos ? [pos.stakesByOutcome[0] ?? 0n, pos.stakesByOutcome[1] ?? 0n] : undefined}
                  selectedOutcome={null}
                  disabled={false}
                  onSelectOutcome={(idx) => {
                    setPreselectOutcome(idx);
                    onOpenMarket(id);
                  }}
                />
              )}

              <div className="market-card-foot mono">
                <span>
                  {formatXlm(m.total_staked_xlm, 0)} XLM pool
                  {pos && pos.totalStake > 0n ? ` · You ${formatXlm(pos.totalStake, 1)}` : ""}
                </span>

                {expired && !m.resolved && !refundMode && kind !== 2 ? (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary interactive"
                    data-leading="true"
                    disabled={Boolean(busy)}
                    onClick={(e) => {
                      e.stopPropagation();
                      onResolvePrice(id);
                    }}
                  >
                    <Gavel size={11} aria-hidden="true" />
                    <span>Settle Now</span>
                  </button>
                ) : (
                  <span className="market-card-cta">
                    <span>Trade</span>
                    <ArrowRight size={12} aria-hidden="true" />
                  </span>
                )}
              </div>
            </article>
          );
        })}

        {filteredMarkets.length === 0 && (
          <div className="panel" style={{ gridColumn: "1 / -1" }}>
            <p className="prose-note">
              No markets match this filter yet. Click <strong>New Market</strong> to launch one permissionlessly.
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
