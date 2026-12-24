import React, { useEffect, useMemo, useState } from "react";
import { ArrowDownRight, ArrowUpRight, Lock, Plus, RefreshCw, X } from "lucide-react";
import { WickStressChart } from "../charts/WickStressChart";
import { formatUsdE7, formatXlm } from "../../lib/format";
import {
  LeverageBucket,
  OracleQuote,
  PoolConfig,
  PoolState,
  PqVaultLock,
  StressReplayResult,
} from "../../lib/stellar";
import { parsePositiveDecimal, validateTokenSymbol } from "../../lib/validators";

interface TradeDeskProps {
  loading: boolean;
  buckets: LeverageBucket[];
  quotes: Record<string, OracleQuote>;
  poolState: PoolState | null;
  poolConfig: PoolConfig | null;
  userBucketShares: Record<number, bigint>;
  userXlmBalance: bigint | null;
  pqLock: PqVaultLock | null;
  stressResult: StressReplayResult | null;
  busy: string | null;
  onBuyToken: (bucketId: number, amountXlm: number) => void;
  onSellToken: (bucketId: number, shares: bigint) => void;
  onSyncToken: (bucketId: number) => void;
  onLaunchToken: (symbol: string, asset: string, leverage: number) => Promise<boolean>;
  onRunStress: (asset: string, crashBps: number) => void;
}

const GAS_BUFFER_STROOPS = 20_000_000n; // 2 XLM reserved for Testnet fees/base reserve

export const TradeDesk: React.FC<TradeDeskProps> = ({
  loading,
  buckets,
  quotes,
  poolState,
  poolConfig,
  userBucketShares,
  userXlmBalance,
  pqLock,
  stressResult,
  busy,
  onBuyToken,
  onSellToken,
  onSyncToken,
  onLaunchToken,
  onRunStress,
}) => {
  const [selectedId, setSelectedId] = useState<number>(0);
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [amountInput, setAmountInput] = useState<string>("50");
  const [amountTouched, setAmountTouched] = useState<boolean>(false);

  // Launch drawer state
  const [showLaunch, setShowLaunch] = useState<boolean>(false);
  const [launchSym, setLaunchSym] = useState<string>("ETH3L");
  const [launchSymTouched, setLaunchSymTouched] = useState<boolean>(false);
  const [launchAsset, setLaunchAsset] = useState<string>("ETH");
  const [launchLev, setLaunchLev] = useState<number>(3);

  useEffect(() => {
    if (buckets.length > 0 && !buckets.some((b) => Number(b.id) === selectedId)) {
      setSelectedId(Number(buckets[0].id));
    }
  }, [buckets, selectedId]);

  const activeBucket = useMemo(
    () => buckets.find((b) => Number(b.id) === selectedId) ?? buckets[0] ?? null,
    [buckets, selectedId]
  );

  const activeQuote = activeBucket ? quotes[activeBucket.asset] : undefined;
  const userShares = activeBucket ? userBucketShares[Number(activeBucket.id)] ?? 0n : 0n;

  // Share NAV in XLM (virtual 1e6 offset mirrors contracts/wickless-pool/src/math.rs)
  const sharePriceXlm = useMemo(() => {
    if (!activeBucket || activeBucket.total_shares <= 0n || activeBucket.bucket_xlm <= 0n) {
      return 1;
    }
    return Number(activeBucket.bucket_xlm) / Number(activeBucket.total_shares);
  }, [activeBucket]);

  const feeBps = useMemo(() => {
    const base = Number(poolConfig?.base_fee_bps ?? 30n);
    const spread = Number(activeQuote?.spread_bps ?? 0n);
    return base + spread;
  }, [poolConfig, activeQuote]);

  const parsedAmount = parsePositiveDecimal(amountInput);
  const amountStroops = parsedAmount.ok ? BigInt(Math.round(parsedAmount.value * 10_000_000)) : 0n;

  const availableBuyStroops =
    userXlmBalance !== null && userXlmBalance > GAS_BUFFER_STROOPS
      ? userXlmBalance - GAS_BUFFER_STROOPS
      : 0n;

  const ticketError = useMemo(() => {
    if (!amountTouched) return null;
    if (!parsedAmount.ok) return parsedAmount.error;
    if (side === "sell" && amountStroops > userShares) {
      return `Exceeds your ${formatXlm(userShares, 2)} share balance.`;
    }
    if (side === "buy" && userXlmBalance !== null && amountStroops > availableBuyStroops) {
      return `Exceeds spendable balance (${formatXlm(availableBuyStroops, 2)} XLM after 2 XLM reserve).`;
    }
    return null;
  }, [amountTouched, parsedAmount, side, amountStroops, userShares, userXlmBalance, availableBuyStroops]);

  const applyPreset = (pct: number) => {
    setAmountTouched(false);
    if (side === "buy") {
      const cap = userXlmBalance !== null ? availableBuyStroops : 500_000_000n; // 50 XLM default fallback before connect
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

  const launchCheck = validateTokenSymbol(launchSym);
  const handleLaunchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLaunchSymTouched(true);
    if (!launchCheck.ok) return;
    const ok = await onLaunchToken(launchCheck.value, launchAsset, launchLev);
    if (ok) {
      setShowLaunch(false);
      setLaunchSymTouched(false);
    }
  };

  const estOutput = useMemo(() => {
    if (!parsedAmount.ok) return 0;
    const afterFee = parsedAmount.value * (1 - feeBps / 10_000);
    return side === "buy" ? afterFee / sharePriceXlm : afterFee * sharePriceXlm;
  }, [parsedAmount, feeBps, sharePriceXlm, side]);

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
          <div className="instrument-strip" role="group" aria-label="Select leveraged token">
            {buckets.map((b) => {
              const id = Number(b.id);
              const lev = Number(b.target_lev);
              const isShort = lev < 0;
              const q = quotes[b.asset];
              return (
                <button
                  key={id}
                  type="button"
                  className="instrument-pill interactive"
                  aria-pressed={activeBucket ? Number(activeBucket.id) === id : false}
                  onClick={() => {
                    setSelectedId(id);
                    setAmountTouched(false);
                  }}
                >
                  <span className="instrument-pill-top">
                    <span>{b.name}</span>
                    <span className={isShort ? "text-short" : "text-long"}>
                      {lev > 0 ? `+${lev}x` : `${lev}x`}
                    </span>
                  </span>
                  <span className="instrument-pill-sub tnum">
                    <span>{b.asset}</span>
                    <span>{q ? formatUsdE7(q.median_price_e7) : "—"}</span>
                  </span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className="btn btn-sm interactive"
            aria-expanded={showLaunch}
            onClick={() => setShowLaunch((v) => !v)}
          >
            {showLaunch ? <X size={13} aria-hidden="true" /> : <Plus size={13} aria-hidden="true" />}
            <span>{showLaunch ? "Close" : "Launch Token"}</span>
          </button>
        </div>

        {showLaunch && (
          <form className="drawer-panel" onSubmit={handleLaunchSubmit} noValidate>
            <div className="row-between">
              <strong style={{ fontSize: "14px" }}>Permissionless Token Launcher</strong>
              <span className="tag tag-neutral">Shares unified Earn Pool</span>
            </div>
            <div className="drawer-grid">
              <div className="field-group">
                <label className="field-label" htmlFor="launch-sym">
                  Token Symbol
                </label>
                <input
                  id="launch-sym"
                  className="field-input mono"
                  value={launchSym}
                  onChange={(e) => setLaunchSym(e.target.value)}
                  onBlur={() => setLaunchSymTouched(true)}
                  placeholder="ETH3L"
                  aria-invalid={launchSymTouched && !launchCheck.ok}
                  aria-describedby={launchSymTouched && !launchCheck.ok ? "launch-sym-err" : undefined}
                />
                {launchSymTouched && !launchCheck.ok && (
                  <span id="launch-sym-err" className="field-error">
                    {launchCheck.error}
                  </span>
                )}
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="launch-asset">
                  Live Oracle Feed
                </label>
                <select
                  id="launch-asset"
                  className="field-select"
                  value={launchAsset}
                  onChange={(e) => setLaunchAsset(e.target.value)}
                >
                  <option value="ETH">ETH (Reflector + RedStone)</option>
                  <option value="BTC">BTC (Reflector + RedStone)</option>
                  <option value="XLM">XLM (Coin-Margined Reflector)</option>
                  <option value="EUR">EUR (Reflector FX)</option>
                </select>
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="launch-lev">
                  Target Leverage
                </label>
                <select
                  id="launch-lev"
                  className="field-select"
                  value={launchLev}
                  onChange={(e) => setLaunchLev(Number(e.target.value))}
                >
                  <option value={3}>+3x Long</option>
                  <option value={2}>+2x Long</option>
                  <option value={-2}>-2x Short</option>
                  <option value={-3}>-3x Short</option>
                </select>
              </div>
            </div>
            <div className="row-between">
              <span className="prose-note" style={{ fontSize: "12.5px" }}>
                Contract verifies live multi-oracle availability before minting the bucket.
              </span>
              <button
                type="submit"
                className="btn btn-sm btn-primary interactive"
                disabled={Boolean(busy)}
              >
                {busy === "Launch Token" ? "Launching…" : "Deploy On-Chain"}
              </button>
            </div>
          </form>
        )}

        {activeBucket && (
          <section className="panel" aria-label={`${activeBucket.name} overview and wick replay`}>
            <div className="verdict-head" style={{ marginBottom: "18px" }}>
              <div>
                <h1 className="verdict-title">
                  <span>{activeBucket.name}</span>
                  <span
                    className={`tag ${Number(activeBucket.target_lev) < 0 ? "tag-short" : "tag-long"}`}
                  >
                    {Number(activeBucket.target_lev) > 0
                      ? `+${activeBucket.target_lev}x Long`
                      : `${activeBucket.target_lev}x Short`}
                  </span>
                </h1>
                <p className="verdict-sub tnum">
                  {activeBucket.asset} Spot:{" "}
                  <strong style={{ color: "var(--ink)" }}>
                    {activeQuote ? formatUsdE7(activeQuote.median_price_e7) : "—"}
                  </strong>
                  {" · "}300s Guarded EMA:{" "}
                  <strong style={{ color: "var(--ink)" }}>
                    {formatUsdE7(activeBucket.ema_price_e7)}
                  </strong>
                  {activeQuote ? ` · Spread ${activeQuote.spread_bps.toString()} bps` : ""}
                </p>
              </div>

              <div className="kpi-stack">
                <p className="kpi-value tnum">
                  {sharePriceXlm.toFixed(4)}
                  <span className="kpi-unit">XLM / share</span>
                </p>
                <div style={{ marginTop: "6px", display: "flex", justifyContent: "flex-end" }}>
                  <button
                    type="button"
                    className="btn btn-sm interactive"
                    disabled={Boolean(busy)}
                    onClick={() => onSyncToken(Number(activeBucket.id))}
                  >
                    <RefreshCw size={12} aria-hidden="true" />
                    {busy === "Sync Token NAV" ? "Syncing…" : "Sync NAV"}
                  </button>
                </div>
              </div>
            </div>

            <WickStressChart
              asset={activeBucket.asset}
              spotPriceE7={activeQuote?.median_price_e7 ?? activeBucket.last_price_e7}
              targetLev={Number(activeBucket.target_lev)}
              stressResult={stressResult}
              busy={Boolean(busy)}
              onVerifyOnChain={(crashBps) => onRunStress(activeBucket.asset, crashBps)}
            />

            <div className="ledger-grid" style={{ marginTop: "18px" }}>
              <div>
                <div className="ledger-cell-label">Liquidation Price</div>
                <div className="ledger-cell-val text-long">None (Auto-Rebalanced)</div>
              </div>
              <div>
                <div className="ledger-cell-label">Bucket Backing</div>
                <div className="ledger-cell-val tnum">{formatXlm(activeBucket.bucket_xlm)} XLM</div>
              </div>
              <div>
                <div className="ledger-cell-label">Your Position</div>
                <div className="ledger-cell-val tnum">{formatXlm(userShares, 2)} shares</div>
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

      {/* Right 35% Sticky Action Ticket */}
      <aside className="ticket-col" aria-label="Leveraged token order ticket">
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
              <span className="kv-val tnum">
                {estOutput > 0
                  ? `${estOutput.toFixed(2)} ${side === "buy" ? "sh" : "XLM"}`
                  : "—"}
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-label">Dynamic Spread + Fee</span>
              <span className="kv-val tnum">{(feeBps / 100).toFixed(2)}% (80% to LPs)</span>
            </div>
            <div className="kv-row">
              <span className="kv-label">Liquidation Risk</span>
              <span className="kv-val text-long">Zero (500 bps/s clamp)</span>
            </div>
            {poolState && (
              <div className="kv-row">
                <span className="kv-label">Shared Pool Depth</span>
                <span className="kv-val tnum">{formatXlm(poolState.lp_xlm, 0)} XLM</span>
              </div>
            )}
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
      </aside>
    </div>
  );
};
