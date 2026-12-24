import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  ChevronDown,
  ExternalLink,
  Lock,
  Play,
  Plus,
  RefreshCw,
} from "lucide-react";
import { LivePriceChart, LiveScrubReadout } from "../charts/LivePriceChart";
import { KeyedStressReplay, WickStressChart } from "../charts/WickStressChart";
import { AssetBadge } from "../common/AssetBadge";
import { MorphButton } from "../ui/MorphButton";
import { RollingNumber } from "../ui/RollingNumber";
import { SlidingSegmented } from "../ui/SlidingSegmented";
import { SlidingTabs } from "../ui/SlidingTabs";
import {
  formatRelativeAge,
  formatSmartUsdE7,
  formatSmartUsdNumber,
  formatXlm,
  middleTruncate,
  stroopsToInputString,
} from "../../lib/format";
import {
  BPS_DENOM,
  bucketExposureXlm,
  clampWickPrice,
  computeBucketPnlDelta,
  computeExecFeeBps,
  computeLagFeeBps,
  computeMaxBuyOrderXlm,
  computeMintShares,
  computeRedeemAssets,
  computeShareNavXlm,
  effectiveLeverageAbs,
  GAS_BUFFER_STROOPS,
} from "../../lib/math";
import {
  bytesEqual,
  EXPLORER_TX_BASE,
  LeverageBucket,
  OracleQuote,
  PoolConfig,
  PoolState,
  PqVaultLock,
  readExistingPqPublicKey,
} from "../../lib/stellar";
import { fetchOnChainProtocolTape, OnChainTapeItem } from "../../lib/tape";
import { parsePositiveDecimal } from "../../lib/validators";

interface TradeDeskProps {
  loading: boolean;
  contractId: string;
  nativeTokenId: string;
  selectedBucketId: number;
  onSelectBucket: (bucketId: number) => void;
  onOpenLibrary: () => void;
  buckets: LeverageBucket[];
  quotes: Record<string, OracleQuote>;
  poolState: PoolState | null;
  poolConfig: PoolConfig | null;
  userBucketShares: Record<number, bigint>;
  userXlmBalance: bigint | null;
  pqLock: PqVaultLock | null;
  nowSec: number;
  lastSyncedAt: number | null;
  stressReplay: KeyedStressReplay | null;
  stressBusy: boolean;
  busy: string | null;
  onBuyToken: (bucketId: number, amountStroops: bigint) => void;
  onSellToken: (bucketId: number, shares: bigint) => void;
  onSyncToken: (bucketId: number) => void;
  onRunStress: (asset: string, crashBps: number) => void;
  onTryLiveTrade: () => void;
}

const CHART_MODE_OPTIONS = [
  { value: "live" as const, label: "Live Chart" },
  { value: "wick" as const, label: "Flash Crash Sim" },
];

const INTEL_TABS = [
  { id: "payoff" as const, label: "vs. 5x Perps" },
  { id: "risk" as const, label: "Pool Safety" },
  { id: "tape" as const, label: "Recent Trades" },
];

export const TradeDesk: React.FC<TradeDeskProps> = ({
  loading,
  contractId,
  nativeTokenId,
  selectedBucketId,
  onSelectBucket,
  onOpenLibrary,
  buckets,
  quotes,
  poolState,
  poolConfig,
  userBucketShares,
  userXlmBalance,
  pqLock,
  nowSec,
  lastSyncedAt,
  stressReplay,
  stressBusy,
  busy,
  onBuyToken,
  onSellToken,
  onSyncToken,
  onRunStress,
  onTryLiveTrade,
}) => {
  const [chartMode, setChartMode] = useState<"live" | "wick">("live");
  const [intelTab, setIntelTab] = useState<"payoff" | "risk" | "tape">("payoff");
  const [tapeScope, setTapeScope] = useState<"market" | "all">("all");
  const [tape, setTape] = useState<OnChainTapeItem[]>([]);
  const [tapeLoading, setTapeLoading] = useState<boolean>(false);
  const [tapeError, setTapeError] = useState<string | null>(null);
  const tapeReqIdRef = useRef(0);
  const lastTapeSyncRef = useRef<number | null>(lastSyncedAt);

  const [scrubReadout, setScrubReadout] = useState<LiveScrubReadout | null>(null);
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [amountInput, setAmountInput] = useState<string>("50");
  const [amountTouched, setAmountTouched] = useState<boolean>(false);

  useEffect(() => {
    if (buckets.length > 0 && !buckets.some((b) => Number(b.id) === selectedBucketId)) {
      onSelectBucket(Number(buckets[0].id));
    }
  }, [buckets, selectedBucketId, onSelectBucket]);

  const activeBucket = useMemo(
    () => buckets.find((b) => Number(b.id) === selectedBucketId) ?? buckets[0] ?? null,
    [buckets, selectedBucketId]
  );

  const activeQuote = activeBucket ? quotes[activeBucket.asset] : undefined;
  const userShares = activeBucket ? userBucketShares[Number(activeBucket.id)] ?? 0n : 0n;
  const userPosValueXlm = useMemo(() => {
    if (!activeBucket || userShares <= 0n) return 0n;
    return computeRedeemAssets(userShares, activeBucket.total_shares, activeBucket.bucket_xlm);
  }, [activeBucket, userShares]);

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
          setTapeError(err instanceof Error ? err.message : "Failed to load on-chain trades.");
        }
      })
      .finally(() => {
        if (reqId === tapeReqIdRef.current) setTapeLoading(false);
      });
  };

  useEffect(() => {
    setScrubReadout(null);
    setAmountTouched(false);
    if (side === "sell") {
      const sh = userBucketShares[selectedBucketId] ?? 0n;
      setAmountInput(stroopsToInputString(sh, 7));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedBucketId]);

  useEffect(() => {
    if (intelTab !== "tape") {
      lastTapeSyncRef.current = lastSyncedAt;
      return;
    }
    const syncedChanged = lastSyncedAt !== null && lastSyncedAt !== lastTapeSyncRef.current;
    lastTapeSyncRef.current = lastSyncedAt;
    loadTape(syncedChanged);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [intelTab, contractId, nativeTokenId, lastSyncedAt]);

  const filteredTape = useMemo(() => {
    if (tapeScope === "all" || !activeBucket) return tape;
    return tape.filter((t) => t.bucketId === Number(activeBucket.id));
  }, [tape, tapeScope, activeBucket]);

  const { sharePriceXlm, pendingDeltaPct, postSyncBucketXlm, postSyncLastPrice } = useMemo(() => {
    if (!activeBucket) {
      return { sharePriceXlm: 1, pendingDeltaPct: 0, postSyncBucketXlm: 0n, postSyncLastPrice: 0n };
    }
    const nav = computeShareNavXlm(activeBucket.bucket_xlm, activeBucket.total_shares);
    let deltaPct = 0;
    let nextBucketXlm = activeBucket.bucket_xlm;
    let nextLastPrice = activeBucket.last_price_e7;

    if (activeQuote && activeBucket.last_price_e7 > 0n && poolState) {
      const dt = BigInt(Math.max(1, nowSec - Number(activeBucket.last_update_ts)));
      const { safePrice } = clampWickPrice(
        activeQuote.median_price_e7,
        activeBucket.last_price_e7,
        activeBucket.ema_price_e7,
        dt
      );
      if (activeBucket.bucket_xlm > 0n) {
        const pnl = computeBucketPnlDelta(
          activeBucket.bucket_xlm,
          activeBucket.target_lev,
          activeBucket.is_coin_margined,
          activeBucket.last_price_e7,
          safePrice,
          poolState.lp_xlm
        );
        deltaPct = (Number(pnl) / Number(activeBucket.bucket_xlm)) * 100;
        nextBucketXlm = activeBucket.bucket_xlm + pnl;
        if (pnl !== 0n) nextLastPrice = safePrice;
      } else {
        nextLastPrice = safePrice;
      }
    }
    return {
      sharePriceXlm: nav,
      pendingDeltaPct: deltaPct,
      postSyncBucketXlm: nextBucketXlm,
      postSyncLastPrice: nextLastPrice,
    };
  }, [activeBucket, activeQuote, poolState, nowSec]);

  const feeBps = useMemo(() => {
    if (!poolConfig) return null;
    const spread = activeQuote?.spread_bps ?? 0n;
    const baseAndSpread = computeExecFeeBps(poolConfig.base_fee_bps, spread);
    const lag =
      activeQuote && activeBucket && postSyncLastPrice > 0n
        ? computeLagFeeBps(activeQuote.median_price_e7, postSyncLastPrice, activeBucket.target_lev)
        : 0n;
    const total = baseAndSpread + lag;
    return total > 5_000n ? 5_000n : total;
  }, [poolConfig, activeQuote, activeBucket, postSyncLastPrice]);

  const maxBuyCapXlm = useMemo(() => {
    if (!poolState || !activeBucket) return null;
    return computeMaxBuyOrderXlm(
      poolState.lp_xlm,
      poolState.ema_depth_xlm,
      poolState.total_exposure_xlm,
      activeBucket.target_lev,
      activeBucket.is_coin_margined
    );
  }, [poolState, activeBucket]);

  const parsedAmount = parsePositiveDecimal(amountInput);
  const amountStroops = parsedAmount.ok ? parsedAmount.stroops : 0n;

  const pqKeyMismatch =
    Boolean(pqLock?.locked) && !bytesEqual(pqLock?.pq_pk, readExistingPqPublicKey());

  const availableBuyStroops =
    userXlmBalance !== null && userXlmBalance > GAS_BUFFER_STROOPS
      ? userXlmBalance - GAS_BUFFER_STROOPS
      : 0n;

  const buyOverLimit =
    side === "buy" &&
    parsedAmount.ok &&
    ((userXlmBalance !== null && amountStroops > availableBuyStroops) ||
      (maxBuyCapXlm !== null && amountStroops > maxBuyCapXlm));

  const anomalyActive = poolConfig ? Number(poolConfig.anomaly_until) > nowSec : false;

  const ticketError = useMemo(() => {
    if (!parsedAmount.ok) return amountTouched ? parsedAmount.error : null;
    if (side === "sell" && amountStroops > userShares) {
      return `Exceeds your ${formatXlm(userShares, 2)} ${activeBucket?.name ?? "token"} balance.`;
    }
    if (side === "buy") {
      if (userXlmBalance !== null && amountStroops > availableBuyStroops) {
        return `Exceeds spendable balance (${formatXlm(availableBuyStroops, 2)} XLM after 2 XLM reserve).`;
      }
      if (maxBuyCapXlm !== null && amountStroops > maxBuyCapXlm) {
        return `Exceeds 80% exposure cap headroom (max ~${formatXlm(maxBuyCapXlm, 1)} XLM).`;
      }
    }
    return null;
  }, [
    amountTouched,
    parsedAmount,
    side,
    amountStroops,
    userShares,
    activeBucket?.name,
    userXlmBalance,
    availableBuyStroops,
    maxBuyCapXlm,
  ]);

  // Deterministic Payoff Sensitivity Matrix computed via exact Soroban contract math
  const payoffRows = useMemo(() => {
    if (!activeBucket || !poolState) return [];
    const lev = Number(activeBucket.target_lev);
    const isShort = lev < 0;
    const moves = isShort ? [30, 18, 10, 5, -5, -10, -20] : [-30, -18, -10, -5, 5, 10, 20];
    const baseSpotE7 = activeQuote?.median_price_e7 ?? activeBucket.last_price_e7;
    if (baseSpotE7 <= 0n) return [];
    const rawNotionalXlm =
      userPosValueXlm > 0n
        ? Number(userPosValueXlm) / 1e7
        : parsedAmount.ok && side === "buy"
        ? parsedAmount.value
        : 100;
    const notionalXlm = Math.max(1, rawNotionalXlm);
    const refStroops = BigInt(Math.round(notionalXlm * 1e7));
    const lpDepth = poolState.lp_xlm;

    return moves.map((movePct) => {
      const targetSpotE7 = BigInt(Math.max(1, Math.round((Number(baseSpotE7) * (100 + movePct)) / 100)));
      // 1-second flash wick (slew-clamped!)
      const { safePrice: wickPrice } = clampWickPrice(targetSpotE7, baseSpotE7, baseSpotE7, 1n);
      const wickDelta = computeBucketPnlDelta(
        refStroops,
        activeBucket.target_lev,
        activeBucket.is_coin_margined,
        baseSpotE7,
        wickPrice,
        lpDepth
      );
      const wickEqXlm = Number(refStroops + wickDelta) / 1e7;
      const wickPct = ((wickEqXlm - notionalXlm) / notionalXlm) * 100;

      // Gradual move (unclamped multi-step up to 1% floor)
      const gradDelta = computeBucketPnlDelta(
        refStroops,
        activeBucket.target_lev,
        activeBucket.is_coin_margined,
        baseSpotE7,
        targetSpotE7,
        lpDepth
      );
      const gradEqXlm = Number(refStroops + gradDelta) / 1e7;

      // Classic 5x Perp (liquidated at >=80% margin loss)
      const classicLev = isShort ? -5 : 5;
      const classicRawPct = classicLev * movePct;
      const classicLiq = classicRawPct <= -80;
      const classicEqXlm = classicLiq ? 0 : Math.max(0, notionalXlm * (1 + classicRawPct / 100));
      const edgeXlm = wickEqXlm - classicEqXlm;

      return {
        movePct,
        targetUsd: Number(targetSpotE7) / 1e7,
        wickEqXlm,
        wickPct,
        gradEqXlm,
        classicLiq,
        classicEqXlm,
        edgeXlm,
        notionalXlm,
      };
    });
  }, [activeBucket, activeQuote, userPosValueXlm, parsedAmount, side, poolState]);

  const applyPreset = (pct: number) => {
    setAmountTouched(false);
    if (side === "buy") {
      if (userXlmBalance === null) return;
      let cap = availableBuyStroops;
      if (maxBuyCapXlm !== null && maxBuyCapXlm < cap) cap = maxBuyCapXlm;
      const target = (cap * BigInt(pct)) / 100n;
      setAmountInput(stroopsToInputString(target, 2));
    } else {
      const target = (userShares * BigInt(pct)) / 100n;
      setAmountInput(stroopsToInputString(target, pct === 100 ? 7 : 4));
    }
  };

  const handleSideChange = (nextSide: "buy" | "sell") => {
    setSide(nextSide);
    setAmountTouched(false);
    if (nextSide === "sell") {
      setAmountInput(stroopsToInputString(userShares, 7));
    } else {
      setAmountInput("50");
    }
  };

  const handleSubmitOrder = (e: React.FormEvent) => {
    e.preventDefault();
    setAmountTouched(true);
    if (!activeBucket || !parsedAmount.ok) return;
    if (side === "buy") {
      if (Boolean(poolConfig?.paused) || anomalyActive || buyOverLimit) return;
      onBuyToken(Number(activeBucket.id), amountStroops);
    } else {
      if (pqKeyMismatch || amountStroops <= 0n || amountStroops > userShares) return;
      onSellToken(Number(activeBucket.id), amountStroops);
    }
  };

  const estOutputStr = useMemo(() => {
    if (!activeBucket || !parsedAmount.ok || amountStroops <= 0n || feeBps === null) return "—";
    if (side === "buy") {
      const fee = (amountStroops * feeBps) / BPS_DENOM;
      const net = amountStroops - fee;
      const estShares = computeMintShares(net, activeBucket.total_shares, postSyncBucketXlm);
      return `${formatXlm(estShares, 2)} ${activeBucket.name}`;
    }
    const gross = computeRedeemAssets(amountStroops, activeBucket.total_shares, postSyncBucketXlm);
    const fee = (gross * feeBps) / BPS_DENOM;
    const payout = gross > fee ? gross - fee : 0n;
    return `${formatXlm(payout, 2)} XLM`;
  }, [activeBucket, parsedAmount, amountStroops, feeBps, side, postSyncBucketXlm]);

  const sideOptions = useMemo(
    () => [
      { value: "buy" as const, label: `Buy ${activeBucket?.name ?? ""}`, tone: "long" as const },
      { value: "sell" as const, label: `Sell ${activeBucket?.name ?? ""}`, tone: "short" as const },
    ],
    [activeBucket?.name]
  );

  const chartModeControl = (
    <SlidingSegmented
      options={CHART_MODE_OPTIONS}
      value={chartMode}
      onChange={(next) => {
        setChartMode(next);
        setScrubReadout(null);
      }}
      ariaLabel="Chart mode"
      size="sm"
    />
  );

  if (loading && buckets.length === 0) {
    return (
      <div className="workbench">
        <div className="stage">
          <div className="skeleton" style={{ height: "64px" }} />
          <div className="skeleton" style={{ height: "280px" }} />
        </div>
        <div className="ticket-col">
          <div className="skeleton" style={{ height: "380px" }} />
        </div>
      </div>
    );
  }

  const activeBucketExp = activeBucket
    ? bucketExposureXlm(activeBucket.bucket_xlm, activeBucket.target_lev, activeBucket.is_coin_margined)
    : 0n;
  const effDepth = poolState
    ? poolState.ema_depth_xlm < poolState.lp_xlm
      ? poolState.ema_depth_xlm
      : poolState.lp_xlm
    : 0n;
  const capXlm = (effDepth * 8000n) / 10000n;
  const bucketCapSharePct = capXlm > 0n ? Number((activeBucketExp * 1000n) / capXlm) / 10 : 0;

  return (
    <div className="workbench">
      {/* Left 65% Visual Stage */}
      <div className="stage">
        {activeBucket && (
          <>
            <section className="stage-section" aria-label={`${activeBucket.name} overview and chart`}>
              <div className="market-hero-head">
                <div>
                  <div className="row-inline" style={{ gap: "8px" }}>
                    <h1 style={{ margin: 0, fontSize: "inherit", lineHeight: 1, display: "flex" }}>
                      <button
                        type="button"
                        className="market-picker-btn interactive"
                        onClick={onOpenLibrary}
                        title="Switch or launch from 20 oracle-verified assets (Press /)"
                      >
                        <AssetBadge symbol={activeBucket.asset} size={28} />
                        <span className="verdict-title">
                          <span>{activeBucket.name}</span>
                        </span>
                        <span
                          className={`tag ${Number(activeBucket.target_lev) < 0 ? "tag-short" : "tag-long"}`}
                        >
                          {Number(activeBucket.target_lev) > 0
                            ? `+${activeBucket.target_lev}x`
                            : `${activeBucket.target_lev}x`}
                        </span>
                        <ChevronDown size={15} style={{ color: "var(--icon)" }} aria-hidden="true" />
                      </button>
                    </h1>
                  </div>

                  <div className="sibling-strip" role="group" aria-label="Quick switch live tokens">
                    {buckets.map((b) => {
                      const id = Number(b.id);
                      const owned = userBucketShares[id] ?? 0n;
                      return (
                        <button
                          key={id}
                          type="button"
                          className="sibling-pill interactive"
                          aria-pressed={Number(activeBucket.id) === id}
                          onClick={() => {
                            onSelectBucket(id);
                            setAmountTouched(false);
                            setScrubReadout(null);
                          }}
                        >
                          <span>{b.name}</span>
                          {owned > 0n && <span className="status-dot live" aria-label="Held position" />}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      className="sibling-pill interactive"
                      onClick={onOpenLibrary}
                    >
                      <Plus size={12} aria-hidden="true" />
                      <span>All 20 Assets</span>
                      <span className="kbd">/</span>
                    </button>
                  </div>
                </div>

                <div className="kpi-stack">
                  <p className="kpi-value">
                    {scrubReadout && chartMode === "live" ? (
                      <RollingNumber value={formatSmartUsdNumber(scrubReadout.priceUsd)} />
                    ) : (
                      <RollingNumber
                        value={
                          activeQuote
                            ? formatSmartUsdE7(activeQuote.median_price_e7)
                            : formatSmartUsdE7(activeBucket.last_price_e7)
                        }
                      />
                    )}
                  </p>
                  <div className="verdict-sub kpi-sub mono">
                    {scrubReadout && chartMode === "live" ? (
                      <span>
                        {scrubReadout.timeLabel} ·{" "}
                        <span className={scrubReadout.deltaPct >= 0 ? "text-long" : "text-short"}>
                          {scrubReadout.deltaPct >= 0 ? "+" : ""}
                          {scrubReadout.deltaPct.toFixed(2)}%
                        </span>
                        {scrubReadout.emaUsd !== null
                          ? ` · Guard ${formatSmartUsdNumber(scrubReadout.emaUsd)}`
                          : ""}
                      </span>
                    ) : (
                      <>
                        <span title="1 share price in XLM and 300s EMA Wick Guard reference">
                          Share price {sharePriceXlm.toFixed(4)} XLM · Guard{" "}
                          {formatSmartUsdE7(activeBucket.ema_price_e7)}
                        </span>
                        <button
                          type="button"
                          className="tray-link-btn tnum interactive"
                          disabled={Boolean(busy)}
                          onClick={() => onSyncToken(Number(activeBucket.id))}
                          title="Permissionlessly sync token NAV and 300s EMA on-chain"
                        >
                          <RefreshCw
                            size={11}
                            className={busy === "Sync Token NAV" ? "spin" : ""}
                            aria-hidden="true"
                          />
                          <span>
                            {busy === "Sync Token NAV"
                              ? "Syncing"
                              : Math.abs(pendingDeltaPct) >= 0.05
                              ? `Sync (${pendingDeltaPct > 0 ? "+" : ""}${pendingDeltaPct.toFixed(2)}%)`
                              : "Sync"}
                          </span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {chartMode === "live" ? (
                <LivePriceChart
                  asset={activeBucket.asset}
                  poolConfig={poolConfig}
                  chartModeControl={chartModeControl}
                  onScrubChange={setScrubReadout}
                />
              ) : (
                <WickStressChart
                  asset={activeBucket.asset}
                  spotPriceE7={activeQuote?.median_price_e7 ?? activeBucket.last_price_e7}
                  targetLev={Number(activeBucket.target_lev)}
                  isCoinMargined={activeBucket.is_coin_margined}
                  chartModeControl={chartModeControl}
                  stressReplay={stressReplay}
                  busy={stressBusy}
                  onVerifyOnChain={(crashBps) => onRunStress(activeBucket.asset, crashBps)}
                />
              )}

              <div className="ledger-grid" style={{ marginTop: "18px" }}>
                <div>
                  <div className="ledger-cell-label">Token Pool</div>
                  <div className="ledger-cell-val mono">{formatXlm(activeBucket.bucket_xlm)} XLM</div>
                </div>
                <div>
                  <div className="ledger-cell-label">Capacity Used</div>
                  <div className="ledger-cell-val mono">{bucketCapSharePct.toFixed(1)}% of limit</div>
                </div>
                <div title={`${activeBucket.rebalance_count} automatic on-chain rebalances`}>
                  <div className="ledger-cell-label">Fees Earned</div>
                  <div className="ledger-cell-val mono">
                    {formatXlm(activeBucket.cumulative_fees_xlm, 2)} XLM
                  </div>
                </div>
              </div>
            </section>

            {/* Conditional Active Position Strip (1-Click Partial Close) */}
            {userShares > 0n && (
              <div className="pos-strip tray-enter" role="region" aria-label={`Your ${activeBucket.name} position`}>
                <div className="pos-strip__metrics mono">
                  <div>
                    <div className="ledger-cell-label">Your Position</div>
                    <div style={{ fontWeight: 600, fontSize: "14px", marginTop: "2px" }}>
                      {formatXlm(userPosValueXlm, 2)} XLM{" "}
                      <span style={{ color: "var(--ink-muted)", fontSize: "12px" }}>
                        ({formatXlm(userShares, 2)} {activeBucket.name})
                      </span>
                    </div>
                  </div>
                  <div>
                    <div className="ledger-cell-label">Liq. Price</div>
                    <div className="text-long" style={{ fontWeight: 600, fontSize: "13px", marginTop: "2px" }}>
                      Never
                    </div>
                  </div>
                </div>

                <div className="row-inline" style={{ gap: "6px" }}>
                  {pqLock?.locked && (
                    <span
                      title={
                        pqKeyMismatch
                          ? "Vault key mismatch — unlock from the browser that enabled this lock"
                          : "Vault locked — partial close auto-signs your quantum key"
                      }
                    >
                      <Lock
                        size={12}
                        className={pqKeyMismatch ? "text-short" : "text-pq"}
                        aria-hidden="true"
                      />
                    </span>
                  )}
                  {([25, 50, 100] as const).map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      className="btn btn-sm interactive mono"
                      disabled={Boolean(busy) || pqKeyMismatch}
                      onClick={() => {
                        const sh = pct === 100 ? userShares : (userShares * BigInt(pct)) / 100n;
                        if (sh > 0n) onSellToken(Number(activeBucket.id), sh);
                      }}
                    >
                      Close {pct}%
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Below-the-Fold 3-Tab Intelligence Dock */}
            <section className="stage-section" aria-label="Market payoff matrix, pool risk, and live tape">
              <div className="row-between" style={{ marginBottom: "14px", alignItems: "flex-end" }}>
                <SlidingTabs
                  items={INTEL_TABS}
                  value={intelTab}
                  onChange={setIntelTab}
                  ariaLabel="Market intelligence views"
                  variant="underline"
                />
                {intelTab === "tape" && (
                  <div className="row-inline" style={{ gap: "6px" }}>
                    <SlidingSegmented
                      options={[
                        { value: "market" as const, label: activeBucket.name },
                        { value: "all" as const, label: "All Protocol" },
                      ]}
                      value={tapeScope}
                      onChange={setTapeScope}
                      ariaLabel="On-chain tape scope"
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

              {intelTab === "payoff" && (
                <div>
                  <div className="data-table-wrap">
                    <table className="data-table mono">
                      <thead>
                        <tr>
                          <th>{activeBucket.asset} Move</th>
                          <th className="num">WICKLESS (1s Crash)</th>
                          <th className="num">Slow Move</th>
                          <th className="num">Classic 5x Perp</th>
                          <th className="num">You Save</th>
                        </tr>
                      </thead>
                      <tbody>
                        {payoffRows.map((row) => (
                          <tr key={row.movePct}>
                            <td>
                              <strong>
                                {row.movePct > 0 ? `+${row.movePct}%` : `${row.movePct}%`}
                              </strong>{" "}
                              <span style={{ color: "var(--ink-muted)", fontSize: "11.5px" }}>
                                ({formatSmartUsdNumber(row.targetUsd, true)})
                              </span>
                            </td>
                            <td className="num text-long">
                              {row.wickEqXlm.toFixed(1)} XLM
                            </td>
                            <td className="num">{row.gradEqXlm.toFixed(1)} XLM</td>
                            <td className="num">
                              {row.classicLiq ? (
                                <span className="tag tag-short">Liquidated</span>
                              ) : (
                                `${row.classicEqXlm.toFixed(1)} XLM`
                              )}
                            </td>
                            <td className={`num ${row.edgeXlm > 0 ? "text-long" : ""}`}>
                              {row.edgeXlm > 0 ? `+${row.edgeXlm.toFixed(1)} XLM` : "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="prose-note mono" style={{ marginTop: "10px", fontSize: "11.5px" }}>
                    Client-side contract-math preview for {payoffRows[0]?.notionalXlm.toFixed(0) ?? "100"} XLM · 5%/sec wick cap &amp; 1% floor enforced on-chain.
                  </p>
                </div>
              )}

              {intelTab === "risk" && (
                <div className="kv-list">
                  <div className="kv-row">
                    <span className="kv-label">Token Pool Exposure</span>
                    <span className="kv-val mono">
                      {formatXlm(activeBucketExp, 1)} XLM ({bucketCapSharePct.toFixed(1)}% of 80% cap)
                    </span>
                  </div>
                  <div className="kv-row">
                    <span className="kv-label">Effective Leverage</span>
                    <span className="kv-val mono">
                      {effectiveLeverageAbs(activeBucket.target_lev, activeBucket.is_coin_margined).toString()}x
                      {activeBucket.is_coin_margined ? " (Coin-margined XLM)" : " (USD-quoted)"}
                    </span>
                  </div>
                  <div className="kv-row">
                    <span className="kv-label">Max Buy Order Now</span>
                    <span className="kv-val mono">
                      {maxBuyCapXlm !== null ? `${formatXlm(maxBuyCapXlm, 1)} XLM` : "—"}
                    </span>
                  </div>
                  <div className="kv-row">
                    <span className="kv-label">Price Feeds</span>
                    <span className="kv-val mono">
                      {activeQuote
                        ? `${activeQuote.sources_used} ${activeQuote.sources_used === 1 ? "feed" : "feeds"} · ${(Number(activeQuote.spread_bps) / 100).toFixed(2)}% spread · ${formatRelativeAge(
                            Number(activeQuote.latest_ts),
                            nowSec
                          )}`
                        : "—"}
                    </span>
                  </div>
                  <div className="kv-row">
                    <span className="kv-label">Safety Guards</span>
                    <span className="kv-val mono">5%/s wick cap · 5m EMA · 8% drawdown pause</span>
                  </div>
                </div>
              )}

              {intelTab === "tape" && (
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
                      No recent transfers indexed for {activeBucket.name} yet. Switch to <strong>All Protocol</strong> or place a trade to see it live.
                    </p>
                  ) : (
                    <div className="data-table-wrap">
                      <table className="data-table mono">
                        <thead>
                          <tr>
                            <th>Time</th>
                            <th>Action</th>
                            <th className="num">Size</th>
                            <th>Trader</th>
                            <th className="num">Proof</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredTape.map((item) => {
                            const bName =
                              item.bucketId !== undefined
                                ? buckets.find((b) => Number(b.id) === item.bucketId)?.name ??
                                  `#${item.bucketId}`
                                : "";
                            return (
                              <tr key={item.txHash}>
                                <td style={{ color: "var(--ink-muted)" }}>
                                  {formatRelativeAge(item.tsSec, nowSec)}
                                </td>
                                <td>
                                  <span className="tape-action">
                                    <span
                                      className={`tape-dot ${
                                        item.method === "buy_token" || item.method === "claim_prediction"
                                          ? "tape-dot--long"
                                          : item.method === "sell_token"
                                          ? "tape-dot--short"
                                          : item.muxId !== undefined
                                          ? "tape-dot--pq"
                                          : "tape-dot--neutral"
                                      }`}
                                      aria-hidden="true"
                                    />
                                    <span>
                                      {item.method === "buy_token"
                                        ? `Buy ${bName}`
                                        : item.method === "sell_token"
                                        ? `Sell ${bName}`
                                        : item.method === "deposit_lp_muxed"
                                        ? `Earn Deposit #${item.muxId?.toString() ?? ""}`
                                        : item.method === "deposit_lp"
                                        ? "Earn Deposit"
                                        : item.method === "withdraw_lp"
                                        ? "Earn Withdraw"
                                        : item.method === "bet_prediction"
                                        ? `Bet #${item.marketId ?? ""}`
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
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </section>
          </>
        )}
      </div>

      {/* Right 35% Dimensional Lifted Action Ticket */}
      <aside className="ticket-col" aria-label="Leveraged token order ticket">
        <div className="ticket-frame">
          <form className="ticket" onSubmit={handleSubmitOrder} noValidate>
            <SlidingSegmented
              options={sideOptions}
              value={side}
              onChange={handleSideChange}
              ariaLabel="Order side"
            />

            <div className={`amount-box ${ticketError ? "invalid" : ""}`}>
              <div className="amount-box-top">
                <label htmlFor="trade-amount-input">
                  {side === "buy" ? "You Pay" : "You Sell"}
                </label>
                <span className="mono">
                  {side === "buy"
                    ? userXlmBalance !== null
                      ? `Bal ${formatXlm(userXlmBalance, 1)} XLM`
                      : "Demo auto-funded"
                    : `Owned ${formatXlm(userShares, 2)} ${activeBucket?.name ?? ""}`}
                </span>
              </div>
              <div className="amount-input-row">
                <input
                  id="trade-amount-input"
                  type="text"
                  inputMode="decimal"
                  className="amount-input"
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  onBlur={() => setAmountTouched(true)}
                  placeholder="0.00"
                  aria-invalid={Boolean(ticketError)}
                  aria-describedby={ticketError ? "trade-amount-err" : undefined}
                />
                <span className="amount-suffix">
                  {side === "buy" ? "XLM" : activeBucket?.name ?? "TOKEN"}
                </span>
              </div>
            </div>

            {ticketError && (
              <div id="trade-amount-err" className="field-error">
                {ticketError}
              </div>
            )}

            {(poolConfig?.paused || anomalyActive) && side === "buy" && (
              <div className="field-error text-warn">
                {poolConfig?.paused
                  ? "Protocol trading is temporarily paused."
                  : "5-minute anomaly drawdown cooldown active."}
              </div>
            )}

            <div className="preset-row" role="group" aria-label="Quick amount presets">
              {side === "buy" && userXlmBalance === null
                ? ["10", "25", "50", "100"].map((v) => (
                    <button
                      key={v}
                      type="button"
                      className="preset-btn interactive"
                      onClick={() => {
                        setAmountInput(v);
                        setAmountTouched(false);
                      }}
                    >
                      {v} XLM
                    </button>
                  ))
                : [25, 50, 75, 100].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      className="preset-btn interactive"
                      disabled={side === "sell" && userShares <= 0n}
                      onClick={() => applyPreset(pct)}
                    >
                      {pct === 100 ? "Max" : `${pct}%`}
                    </button>
                  ))}
            </div>

            <div className="kv-list">
              <div className="kv-row">
                <span className="kv-label">{side === "buy" ? "Est. Receive" : "Est. Payout"}</span>
                <span className="kv-val mono">{estOutputStr}</span>
              </div>
              <div className="kv-row" title="80% of fees go directly to Earn Pool LPs">
                <span className="kv-label">Fee</span>
                <span className="kv-val mono">
                  {feeBps !== null ? `${(Number(feeBps) / 100).toFixed(2)}%` : "—"}
                </span>
              </div>
              {side === "buy" && maxBuyCapXlm !== null && (
                <div className="kv-row" title="Maximum single buy within the protocol 80% exposure cap">
                  <span className="kv-label">Pool Limit</span>
                  <span className="kv-val mono">{formatXlm(maxBuyCapXlm, 1)} XLM</span>
                </div>
              )}
            </div>

            {side === "sell" && pqLock?.locked && (
              <div
                className="row-inline"
                style={{ fontSize: "12px", color: pqKeyMismatch ? "var(--short)" : "var(--pq)" }}
              >
                <Lock size={12} aria-hidden="true" />
                <span>
                  {pqKeyMismatch
                    ? "Vault key mismatch — unlock from the browser that enabled this lock."
                    : "Vault locked — Sell auto-signs your quantum key."}
                </span>
              </div>
            )}

            <MorphButton
              type="submit"
              variant={side === "buy" ? "long" : "short"}
              size="lg"
              pending={
                (side === "buy" && busy === "Buy Token") ||
                (side === "sell" && busy === "Sell Token")
              }
              pendingLabel={side === "buy" ? "Buying on Testnet…" : "Selling to XLM…"}
              label={
                side === "buy"
                  ? `Buy ${activeBucket?.name ?? "Token"}`
                  : `Sell ${activeBucket?.name ?? "Token"}`
              }
              icon={
                side === "buy" ? (
                  <ArrowUpRight size={15} aria-hidden="true" />
                ) : (
                  <ArrowDownRight size={15} aria-hidden="true" />
                )
              }
              disabled={
                Boolean(busy) ||
                !activeBucket ||
                !parsedAmount.ok ||
                (side === "buy" && (Boolean(poolConfig?.paused) || anomalyActive || buyOverLimit)) ||
                (side === "sell" && (pqKeyMismatch || userShares <= 0n || amountStroops > userShares))
              }
            />
          </form>

          <div className="ticket-tray-footer">
            <span>No liquidations · Flash-wick guard</span>
            <button
              type="button"
              className="tray-link-btn interactive"
              disabled={Boolean(busy)}
              onClick={onTryLiveTrade}
            >
              <Play size={10} aria-hidden="true" />
              <span>{busy === "Try Live Trade" ? "Executing…" : "1-Click Live Trade"}</span>
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
};
