import React, { useEffect, useMemo, useState } from "react";
import { ArrowDownRight, ArrowUpRight, Library, Lock, Play, RefreshCw, ShieldAlert, Zap } from "lucide-react";
import { LivePriceChart } from "../charts/LivePriceChart";
import { KeyedStressReplay, WickStressChart } from "../charts/WickStressChart";
import { AssetBadge } from "../common/AssetBadge";
import { SplitNumber } from "../common/SplitNumber";
import { formatRelativeAge, formatSmartUsdE7, formatXlm } from "../../lib/format";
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
  onTestRefusal: () => void;
}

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
  onTestRefusal,
}) => {
  const [chartMode, setChartMode] = useState<"live" | "wick">("live");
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

  // Exact BigInt NAV + pending mark-to-market rebalance projection
  const { sharePriceXlm, pendingDeltaPct, emaDiffPct } = useMemo(() => {
    if (!activeBucket) return { sharePriceXlm: 1, pendingDeltaPct: 0, emaDiffPct: 0 };
    const nav = computeShareNavXlm(activeBucket.bucket_xlm, activeBucket.total_shares);
    let deltaPct = 0;
    let emaDiff = 0;

    if (activeQuote && activeBucket.last_price_e7 > 0n) {
      const dt = BigInt(Math.max(1, nowSec - Number(activeBucket.last_update_ts)));
      const { safePrice } = clampWickPrice(
        activeQuote.median_price_e7,
        activeBucket.last_price_e7,
        activeBucket.ema_price_e7,
        dt
      );
      if (activeBucket.bucket_xlm > 0n && poolState) {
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
      if (activeBucket.ema_price_e7 > 0n) {
        emaDiff =
          ((Number(activeQuote.median_price_e7) - Number(activeBucket.ema_price_e7)) /
            Number(activeBucket.ema_price_e7)) *
          100;
      }
    }
    return { sharePriceXlm: nav, pendingDeltaPct: deltaPct, emaDiffPct: emaDiff };
  }, [activeBucket, activeQuote, poolState, nowSec]);

  // Exact contract formula: base_fee_bps + spread_bps / 2 (contracts/wickless-pool/src/math.rs:124)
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

  // Exact BigInt buy/sell output estimation matching lib.rs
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

  if (loading && buckets.length === 0) {
    return (
      <div className="workbench">
        <div className="stage">
          <div className="skeleton" style={{ height: "54px" }} />
          <div className="skeleton" style={{ height: "340px" }} />
        </div>
        <div className="ticket-col">
          <div className="skeleton" style={{ height: "380px" }} />
        </div>
      </div>
    );
  }

  return (
    <div className="workbench">
      {/* Left 65% Visual Stage */}
      <div className="stage">
        <div className="switcher-row">
          <div className="instrument-strip" role="group" aria-label="Select live leveraged token">
            {buckets.map((b) => {
              const id = Number(b.id);
              const lev = Number(b.target_lev);
              const isShort = lev < 0;
              const q = quotes[b.asset];
              const owned = userBucketShares[id] ?? 0n;
              return (
                <button
                  key={id}
                  type="button"
                  className="instrument-pill interactive"
                  aria-pressed={activeBucket ? Number(activeBucket.id) === id : false}
                  onClick={() => {
                    onSelectBucket(id);
                    setAmountTouched(false);
                  }}
                >
                  <span className="instrument-pill-top">
                    <span className="row-inline" style={{ gap: "6px" }}>
                      <AssetBadge symbol={b.asset} size={18} />
                      <span>{b.name}</span>
                    </span>
                    <span className={isShort ? "text-short" : "text-long"}>
                      {lev > 0 ? `+${lev}x` : `${lev}x`}
                    </span>
                  </span>
                  <span className="instrument-pill-sub tnum">
                    <span>
                      {b.asset}
                      {owned > 0n ? ` · ${formatXlm(owned, 1)} sh` : b.is_coin_margined ? " · Coin" : ""}
                    </span>
                    <span>{q ? formatSmartUsdE7(q.median_price_e7) : "—"}</span>
                  </span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className="btn btn-sm btn-primary interactive"
            onClick={onOpenLibrary}
            title="Browse 20 oracle-verified assets and launch tokens in 1 click (Press /)"
          >
            <Library size={13} aria-hidden="true" />
            <span>Token Library</span>
            <span className="kbd" style={{ background: "rgba(255,255,255,0.16)", color: "#fff", borderColor: "rgba(255,255,255,0.28)" }}>
              /
            </span>
          </button>
        </div>

        {activeBucket && (
          <section className="stage-section" aria-label={`${activeBucket.name} live price chart and wick replay`}>
            <div className="verdict-head" style={{ marginBottom: "18px" }}>
              <div>
                <h1 className="verdict-title">
                  <AssetBadge symbol={activeBucket.asset} size={28} />
                  <span>{activeBucket.name}</span>
                  <span
                    className={`tag ${Number(activeBucket.target_lev) < 0 ? "tag-short" : "tag-long"}`}
                  >
                    {Number(activeBucket.target_lev) > 0
                      ? `+${activeBucket.target_lev}x Long`
                      : `${activeBucket.target_lev}x Short`}
                  </span>
                  {activeBucket.is_coin_margined && <span className="tag tag-neutral">Coin-Margined</span>}
                </h1>
                <p className="verdict-sub tnum">
                  {activeBucket.asset} Spot:{" "}
                  <strong style={{ color: "var(--ink)" }}>
                    {activeQuote ? formatSmartUsdE7(activeQuote.median_price_e7) : "—"}
                  </strong>
                  {" · "}300s EMA:{" "}
                  <strong style={{ color: "var(--ink)" }}>
                    {formatSmartUsdE7(activeBucket.ema_price_e7)}
                  </strong>
                  {Math.abs(emaDiffPct) >= 0.01 && (
                    <span> ({emaDiffPct > 0 ? "+" : ""}{emaDiffPct.toFixed(2)}%)</span>
                  )}
                  {" · "}Synced {formatRelativeAge(Number(activeBucket.last_update_ts), nowSec)}
                </p>
              </div>

              <div className="kpi-stack">
                <p className="kpi-value tnum">
                  <SplitNumber value={sharePriceXlm.toFixed(4)} unit="XLM / sh" />
                </p>
                <div style={{ marginTop: "6px", display: "flex", justifyContent: "flex-end", gap: "6px", flexWrap: "wrap" }}>
                  <div className="seg-track" role="group" aria-label="Chart mode">
                    <button
                      type="button"
                      className="seg-btn interactive"
                      aria-pressed={chartMode === "live"}
                      onClick={() => setChartMode("live")}
                      style={{ minHeight: "26px", fontSize: "12px", padding: "0 9px" }}
                    >
                      Live Price
                    </button>
                    <button
                      type="button"
                      className="seg-btn interactive"
                      aria-pressed={chartMode === "wick"}
                      onClick={() => setChartMode("wick")}
                      style={{ minHeight: "26px", fontSize: "12px", padding: "0 9px", display: "inline-flex", alignItems: "center", gap: "4px" }}
                    >
                      <Zap size={11} aria-hidden="true" />
                      Wick Replay
                    </button>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm interactive"
                    disabled={Boolean(busy)}
                    onClick={() => onSyncToken(Number(activeBucket.id))}
                  >
                    <RefreshCw size={12} aria-hidden="true" />
                    <span>
                      {busy === "Sync Token NAV"
                        ? "Syncing…"
                        : Math.abs(pendingDeltaPct) >= 0.05
                        ? `Sync NAV (${pendingDeltaPct > 0 ? "+" : ""}${pendingDeltaPct.toFixed(2)}%)`
                        : "Sync NAV"}
                    </span>
                  </button>
                </div>
              </div>
            </div>

            {chartMode === "live" ? (
              <LivePriceChart
                asset={activeBucket.asset}
                poolConfig={poolConfig}
                liveSpotE7={activeQuote?.median_price_e7 ?? activeBucket.last_price_e7}
                onSwitchToWickMode={() => setChartMode("wick")}
              />
            ) : (
              <WickStressChart
                asset={activeBucket.asset}
                spotPriceE7={activeQuote?.median_price_e7 ?? activeBucket.last_price_e7}
                targetLev={Number(activeBucket.target_lev)}
                isCoinMargined={activeBucket.is_coin_margined}
                stressReplay={stressReplay}
                busy={busy === "Stress Replay"}
                onVerifyOnChain={(crashBps) => onRunStress(activeBucket.asset, crashBps)}
              />
            )}

            <div className="ledger-grid" style={{ marginTop: "18px" }}>
              <div>
                <div className="ledger-cell-label">Liquidation Price</div>
                <div className="ledger-cell-val text-long">None (500 bps/s Guard)</div>
              </div>
              <div>
                <div className="ledger-cell-label">Bucket Backing</div>
                <div className="ledger-cell-val tnum">{formatXlm(activeBucket.bucket_xlm)} XLM</div>
              </div>
              <div>
                <div className="ledger-cell-label">Your Position</div>
                <div className="ledger-cell-val tnum">
                  {formatXlm(userShares, 2)} sh
                  {userShares > 0n
                    ? ` (${formatXlm(computeRedeemAssets(userShares, activeBucket.total_shares, activeBucket.bucket_xlm), 1)} XLM)`
                    : ""}
                </div>
              </div>
              <div>
                <div className="ledger-cell-label">Rebalances / Fees</div>
                <div className="ledger-cell-val tnum">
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
          <div className="seg-track" role="group" aria-label="Order side">
            <button
              type="button"
              className="seg-btn seg-long interactive"
              aria-pressed={side === "buy"}
              onClick={() => handleSideChange("buy")}
            >
              Buy {activeBucket?.name ?? ""}
            </button>
            <button
              type="button"
              className="seg-btn seg-short interactive"
              aria-pressed={side === "sell"}
              onClick={() => handleSideChange("sell")}
            >
              Sell {activeBucket?.name ?? ""}
            </button>
          </div>

          <div className={`amount-box ${ticketError ? "invalid" : ""}`}>
            <div className="amount-box-top">
              <label htmlFor="trade-amount-input">
                {side === "buy" ? "Order Size" : "Shares to Redeem"}
              </label>
              <span className="tnum">
                {side === "buy"
                  ? `Wallet: ${userXlmBalance !== null ? `${formatXlm(userXlmBalance, 1)} XLM` : "Auto-funded on click"}`
                  : `Owned: ${formatXlm(userShares, 2)} sh`}
              </span>
            </div>
            <div className="amount-input-row">
              <input
                id="trade-amount-input"
                type="text"
                inputMode="decimal"
                className="amount-input tnum"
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
            <div className="field-error" style={{ color: "var(--warn)" }}>
              {poolConfig?.paused
                ? "Protocol trading is temporarily paused."
                : "5-minute anomaly drawdown cooldown active — new buys paused."}
            </div>
          )}

          <div className="preset-row" role="group" aria-label="Amount percentage presets">
            {[25, 50, 75, 100].map((pct) => (
              <button
                key={pct}
                type="button"
                className="preset-btn interactive tnum"
                disabled={side === "sell" && userShares <= 0n}
                onClick={() => applyPreset(pct)}
              >
                {pct === 100 ? "Max" : `${pct}%`}
              </button>
            ))}
          </div>

          <div className="kv-list">
            <div className="kv-row">
              <span className="kv-label">{side === "buy" ? "Est. Shares Received" : "Est. XLM Payout"}</span>
              <span className="kv-val tnum">{estOutputStr}</span>
            </div>
            <div className="kv-row">
              <span className="kv-label">Dynamic Execution Fee</span>
              <span className="kv-val tnum">
                {(Number(feeBps) / 100).toFixed(2)}% (80% to LPs)
              </span>
            </div>
            {side === "buy" && maxBuyCapXlm !== null && (
              <div className="kv-row">
                <span className="kv-label">Max Order (80% Cap)</span>
                <span className="kv-val tnum">{formatXlm(maxBuyCapXlm, 1)} XLM</span>
              </div>
            )}
            <div className="kv-row">
              <span className="kv-label">Liquidation Risk</span>
              <span className="kv-val text-long">Zero (Auto-Rebalanced)</span>
            </div>
          </div>

          {side === "sell" && pqLock?.locked && (
            <div className="row-inline" style={{ fontSize: "12.5px", color: "var(--pq)" }}>
              <Lock size={13} aria-hidden="true" />
              <span>PQ Vault armed — Sell auto-signs a 3,309 B ML-DSA-65 proof.</span>
            </div>
          )}

          <button
            type="submit"
            className={`btn btn-lg interactive ${side === "buy" ? "btn-long" : "btn-short"}`}
            disabled={
              Boolean(busy) ||
              !activeBucket ||
              !parsedAmount.ok ||
              (side === "buy" && (Boolean(poolConfig?.paused) || anomalyActive)) ||
              (side === "sell" && (userShares <= 0n || amountStroops > userShares))
            }
          >
            {side === "buy" ? (
              <>
                <ArrowUpRight size={16} aria-hidden="true" />
                {busy === "Buy Token" ? "Executing on Testnet…" : `Buy ${activeBucket?.name ?? "Token"}`}
              </>
            ) : (
              <>
                <ArrowDownRight size={16} aria-hidden="true" />
                {busy === "Sell Token" ? "Settling to XLM…" : `Sell ${activeBucket?.name ?? "Token"}`}
              </>
            )}
          </button>
        </form>
        <div className="ticket-tray-footer">
          <button
            type="button"
            className="tray-link-btn interactive"
            disabled={Boolean(busy)}
            onClick={onTryLiveTrade}
          >
            <Play size={11} aria-hidden="true" />
            <span>{busy === "Try Live Trade" ? "Executing…" : "1-Click Live Trade"}</span>
          </button>
          <button
            type="button"
            className="tray-link-btn interactive"
            disabled={Boolean(busy)}
            onClick={onTestRefusal}
          >
            <ShieldAlert size={11} style={{ color: "var(--warn)" }} aria-hidden="true" />
            <span>{busy === "Test On-Chain Refusal" ? "Verifying…" : "Test Refusal (#15)"}</span>
          </button>
        </div>
        </div>
      </aside>
    </div>
  );
};
