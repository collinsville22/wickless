import React, { useEffect, useMemo, useState } from "react";
import { ArrowDownRight, ArrowUpRight, ChevronDown, Lock, Play, Plus, RefreshCw } from "lucide-react";
import { LivePriceChart, LiveScrubReadout } from "../charts/LivePriceChart";
import { KeyedStressReplay, WickStressChart } from "../charts/WickStressChart";
import { AssetBadge } from "../common/AssetBadge";
import { MorphButton } from "../ui/MorphButton";
import { RollingNumber } from "../ui/RollingNumber";
import { SlidingSegmented } from "../ui/SlidingSegmented";
import { formatSmartUsdE7, formatSmartUsdNumber, formatXlm } from "../../lib/format";
import {
  BPS_DENOM,
  clampWickPrice,
  computeBucketPnlDelta,
  computeExecFeeBps,
  computeMaxBuyOrderXlm,
  computeMintShares,
  computeRedeemAssets,
  computeShareNavXlm,
  GAS_BUFFER_STROOPS,
} from "../../lib/math";
import {
  LeverageBucket,
  OracleQuote,
  PoolConfig,
  PoolState,
  PqVaultLock,
} from "../../lib/stellar";
import { parsePositiveDecimal } from "../../lib/validators";

interface TradeDeskProps {
  loading: boolean;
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
  stressReplay: KeyedStressReplay | null;
  busy: string | null;
  onBuyToken: (bucketId: number, amountXlm: number) => void;
  onSellToken: (bucketId: number, shares: bigint) => void;
  onSyncToken: (bucketId: number) => void;
  onRunStress: (asset: string, crashBps: number) => void;
  onTryLiveTrade: () => void;
}

const CHART_MODE_OPTIONS = [
  { value: "live" as const, label: "Live Price" },
  { value: "wick" as const, label: "Wick Replay" },
];

export const TradeDesk: React.FC<TradeDeskProps> = ({
  loading,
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
  stressReplay,
  busy,
  onBuyToken,
  onSellToken,
  onSyncToken,
  onRunStress,
  onTryLiveTrade,
}) => {
  const [chartMode, setChartMode] = useState<"live" | "wick">("live");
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

  const { sharePriceXlm, pendingDeltaPct } = useMemo(() => {
    if (!activeBucket) return { sharePriceXlm: 1, pendingDeltaPct: 0 };
    const nav = computeShareNavXlm(activeBucket.bucket_xlm, activeBucket.total_shares);
    let deltaPct = 0;

    if (activeQuote && activeBucket.last_price_e7 > 0n && activeBucket.bucket_xlm > 0n && poolState) {
      const dt = BigInt(Math.max(1, nowSec - Number(activeBucket.last_update_ts)));
      const { safePrice } = clampWickPrice(
        activeQuote.median_price_e7,
        activeBucket.last_price_e7,
        activeBucket.ema_price_e7,
        dt
      );
      const pnl = computeBucketPnlDelta(
        activeBucket.bucket_xlm,
        activeBucket.target_lev,
        activeBucket.is_coin_margined,
        activeBucket.last_price_e7,
        safePrice,
        poolState.lp_xlm
      );
      deltaPct = (Number(pnl) / Number(activeBucket.bucket_xlm)) * 100;
    }
    return { sharePriceXlm: nav, pendingDeltaPct: deltaPct };
  }, [activeBucket, activeQuote, poolState, nowSec]);

  const feeBps = useMemo(() => {
    const base = poolConfig?.base_fee_bps ?? 30n;
    const spread = activeQuote?.spread_bps ?? 0n;
    return computeExecFeeBps(base, spread);
  }, [poolConfig, activeQuote]);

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
  const amountStroops = parsedAmount.ok ? BigInt(Math.round(parsedAmount.value * 10_000_000)) : 0n;

  const availableBuyStroops =
    userXlmBalance !== null && userXlmBalance > GAS_BUFFER_STROOPS
      ? userXlmBalance - GAS_BUFFER_STROOPS
      : 0n;

  const anomalyActive = poolConfig ? Number(poolConfig.anomaly_until) > nowSec : false;

  const ticketError = useMemo(() => {
    if (!amountTouched) return null;
    if (!parsedAmount.ok) return parsedAmount.error;
    if (side === "sell" && amountStroops > userShares) {
      return `Exceeds your ${formatXlm(userShares, 2)} share balance.`;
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
    userXlmBalance,
    availableBuyStroops,
    maxBuyCapXlm,
  ]);

  const applyPreset = (pct: number) => {
    setAmountTouched(false);
    if (side === "buy") {
      let cap = userXlmBalance !== null ? availableBuyStroops : 500_000_000n;
      if (maxBuyCapXlm !== null && maxBuyCapXlm < cap) cap = maxBuyCapXlm;
      const target = (cap * BigInt(pct)) / 100n;
      const xlm = Number(target) / 10_000_000;
      setAmountInput(xlm > 0 ? xlm.toFixed(2).replace(/\.00$/, "") : "10");
    } else {
      const target = (userShares * BigInt(pct)) / 100n;
      const sh = Number(target) / 10_000_000;
      setAmountInput(sh > 0 ? sh.toFixed(4).replace(/0+$/, "").replace(/\.$/, "") : "0");
    }
  };

  const handleSideChange = (nextSide: "buy" | "sell") => {
    setSide(nextSide);
    setAmountTouched(false);
    if (nextSide === "sell") {
      if (userShares > 0n) {
        const sh = Number(userShares) / 10_000_000;
        setAmountInput(sh.toFixed(4).replace(/0+$/, "").replace(/\.$/, ""));
      } else {
        setAmountInput("0");
      }
    } else {
      setAmountInput("50");
    }
  };

  const handleSubmitOrder = (e: React.FormEvent) => {
    e.preventDefault();
    setAmountTouched(true);
    if (!activeBucket || !parsedAmount.ok) return;
    if (side === "buy") {
      onBuyToken(Number(activeBucket.id), parsedAmount.value);
    } else {
      if (amountStroops <= 0n || amountStroops > userShares) return;
      onSellToken(Number(activeBucket.id), amountStroops);
    }
  };

  const estOutputStr = useMemo(() => {
    if (!activeBucket || !parsedAmount.ok || amountStroops <= 0n) return "—";
    if (side === "buy") {
      const fee = (amountStroops * feeBps) / BPS_DENOM;
      const net = amountStroops - fee;
      const estShares = computeMintShares(net, activeBucket.total_shares, activeBucket.bucket_xlm);
      return `${formatXlm(estShares, 2)} sh`;
    }
    const gross = computeRedeemAssets(amountStroops, activeBucket.total_shares, activeBucket.bucket_xlm);
    const fee = (gross * feeBps) / BPS_DENOM;
    const payout = gross > fee ? gross - fee : 0n;
    return `${formatXlm(payout, 2)} XLM`;
  }, [activeBucket, parsedAmount, amountStroops, feeBps, side]);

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

  return (
    <div className="workbench">
      {/* Left 65% Visual Stage (Stage-on-Ground: 2 crisp rows above SVG!) */}
      <div className="stage">
        {activeBucket && (
          <section className="stage-section" aria-label={`${activeBucket.name} overview and chart`}>
            {/* Row 1: Unified Market Header (Hero Picker + Sibling Switches + Split-Decimal Rolling NAV) */}
            <div className="market-hero-head">
              <div>
                <div className="row-inline" style={{ gap: "8px" }}>
                  <button
                    type="button"
                    className="market-picker-btn interactive"
                    onClick={onOpenLibrary}
                    title="Switch or launch from 20 oracle-verified assets (Press /)"
                  >
                    <AssetBadge symbol={activeBucket.asset} size={28} />
                    <h1 className="verdict-title">
                      <span>{activeBucket.name}</span>
                    </h1>
                    <span
                      className={`tag ${Number(activeBucket.target_lev) < 0 ? "tag-short" : "tag-long"}`}
                    >
                      {Number(activeBucket.target_lev) > 0
                        ? `+${activeBucket.target_lev}x`
                        : `${activeBucket.target_lev}x`}
                    </span>
                    <ChevronDown size={15} style={{ color: "var(--icon)" }} aria-hidden="true" />
                  </button>
                </div>

                {/* Quiet inline sibling token switches + subtle Launch trigger */}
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
                    <span>Launch</span>
                    <span className="kbd">/</span>
                  </button>
                </div>
              </div>

              {/* Hero Readout: Headline IS the Scrub Readout (Benji chart-scrub pattern!) */}
              <div className="kpi-stack">
                <p className="kpi-value">
                  {scrubReadout && chartMode === "live" ? (
                    <RollingNumber value={formatSmartUsdNumber(scrubReadout.priceUsd)} />
                  ) : (
                    <RollingNumber value={sharePriceXlm.toFixed(4)} unit="XLM / sh" />
                  )}
                </p>
                <div className="verdict-sub mono" style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: "8px", flexWrap: "wrap" }}>
                  {scrubReadout && chartMode === "live" ? (
                    <span>
                      {scrubReadout.timeLabel} ·{" "}
                      <span className={scrubReadout.deltaPct >= 0 ? "text-long" : "text-short"}>
                        {scrubReadout.deltaPct >= 0 ? "+" : ""}
                        {scrubReadout.deltaPct.toFixed(2)}%
                      </span>
                      {scrubReadout.emaUsd !== null
                        ? ` · EMA ${formatSmartUsdNumber(scrubReadout.emaUsd)}`
                        : ""}
                    </span>
                  ) : (
                    <>
                      <span>
                        {activeBucket.asset}{" "}
                        {activeQuote ? formatSmartUsdE7(activeQuote.median_price_e7) : "—"} · EMA{" "}
                        {formatSmartUsdE7(activeBucket.ema_price_e7)}
                      </span>
                      <button
                        type="button"
                        className="tray-link-btn interactive"
                        disabled={Boolean(busy)}
                        onClick={() => onSyncToken(Number(activeBucket.id))}
                        title="Permissionlessly sync bucket NAV and 300s EMA on-chain"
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

            {/* Row 2 + SVG Canvas */}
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
                busy={busy === "Stress Replay"}
                onVerifyOnChain={(crashBps) => onRunStress(activeBucket.asset, crashBps)}
              />
            )}

            {/* Clean 3-Column Hairline Ledger (Zero duplicate liquidation row) */}
            <div className="ledger-grid" style={{ marginTop: "18px" }}>
              <div>
                <div className="ledger-cell-label">Bucket Backing</div>
                <div className="ledger-cell-val mono">{formatXlm(activeBucket.bucket_xlm)} XLM</div>
              </div>
              <div>
                <div className="ledger-cell-label">Your Position</div>
                <div className="ledger-cell-val mono">
                  {formatXlm(userShares, 2)} sh
                  {userShares > 0n
                    ? ` · ${formatXlm(
                        computeRedeemAssets(userShares, activeBucket.total_shares, activeBucket.bucket_xlm),
                        1
                      )} XLM`
                    : ""}
                </div>
              </div>
              <div>
                <div className="ledger-cell-label">Rebalances / Fees</div>
                <div className="ledger-cell-val mono">
                  {activeBucket.rebalance_count} · {formatXlm(activeBucket.cumulative_fees_xlm, 2)} XLM
                </div>
              </div>
            </div>
          </section>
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
                  {side === "buy" ? "Order Size" : "Shares to Redeem"}
                </label>
                <span className="mono">
                  {side === "buy"
                    ? userXlmBalance !== null
                      ? `Bal ${formatXlm(userXlmBalance, 1)} XLM`
                      : "Auto-funded on click"
                    : `Owned ${formatXlm(userShares, 2)} sh`}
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
                <span className="amount-suffix">{side === "buy" ? "XLM" : "SHARES"}</span>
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

            <div className="preset-row" role="group" aria-label="Amount percentage presets">
              {[25, 50, 75, 100].map((pct) => (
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
              <div className="kv-row">
                <span className="kv-label">Execution Fee (80% LPs)</span>
                <span className="kv-val mono">{(Number(feeBps) / 100).toFixed(2)}%</span>
              </div>
              {side === "buy" && maxBuyCapXlm !== null && (
                <div className="kv-row">
                  <span className="kv-label">Max Order (80% Cap)</span>
                  <span className="kv-val mono">{formatXlm(maxBuyCapXlm, 1)} XLM</span>
                </div>
              )}
            </div>

            {side === "sell" && pqLock?.locked && (
              <div className="row-inline" style={{ fontSize: "12px", color: "var(--pq)" }}>
                <Lock size={12} aria-hidden="true" />
                <span>PQ Vault armed — Sell auto-signs ML-DSA-65 proof.</span>
              </div>
            )}

            <MorphButton
              type="submit"
              variant="primary"
              size="lg"
              pending={busy === "Buy Token" || busy === "Sell Token"}
              pendingLabel={side === "buy" ? "Executing on Testnet…" : "Settling to XLM…"}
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
                (side === "buy" && (Boolean(poolConfig?.paused) || anomalyActive)) ||
                (side === "sell" && (userShares <= 0n || amountStroops > userShares))
              }
            />
          </form>

          <div className="ticket-tray-footer">
            <span>Zero liquidation · 500 bps/s guard</span>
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
