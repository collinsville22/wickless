import React, { useMemo, useState } from "react";
import { CheckCircle2, Lock, ShieldCheck } from "lucide-react";
import { ExposureSafetyGauge } from "../charts/ExposureSafetyGauge";
import { AssetBadge } from "../common/AssetBadge";
import { SplitNumber } from "../common/SplitNumber";
import { formatXlm, middleTruncate } from "../../lib/format";
import {
  bucketExposureXlm,
  computeMaxWithdrawableLpXlm,
  computeMintShares,
  computeRedeemAssets,
  computeShareNavXlm,
  GAS_BUFFER_STROOPS,
} from "../../lib/math";
import {
  encodeMuxedContractW,
  LeverageBucket,
  PoolState,
  PqVaultLock,
  PredictionMarket,
} from "../../lib/stellar";
import { parseMuxId, parsePositiveDecimal } from "../../lib/validators";

interface EarnDeskProps {
  loading: boolean;
  contractId: string;
  poolState: PoolState | null;
  conserved: boolean | null;
  buckets: LeverageBucket[];
  predictions: PredictionMarket[];
  userLpShares: bigint;
  userXlmBalance: bigint | null;
  pqLock: PqVaultLock | null;
  muxIdStr: string;
  muxLpTotal: bigint;
  busy: string | null;
  onMuxIdChange: (next: string) => void;
  onDepositLp: (amountXlm: number, useMuxed: boolean, muxId: bigint) => void;
  onWithdrawLp: (shares: bigint) => void;
}

export const EarnDesk: React.FC<EarnDeskProps> = ({
  loading,
  contractId,
  poolState,
  conserved,
  buckets,
  predictions,
  userLpShares,
  userXlmBalance,
  pqLock,
  muxIdStr,
  muxLpTotal,
  busy,
  onMuxIdChange,
  onDepositLp,
  onWithdrawLp,
}) => {
  const [side, setSide] = useState<"deposit" | "withdraw">("deposit");
  const [amountInput, setAmountInput] = useState<string>("250");
  const [amountTouched, setAmountTouched] = useState<boolean>(false);
  const [useMuxed, setUseMuxed] = useState<boolean>(true);
  const [muxTouched, setMuxTouched] = useState<boolean>(false);

  // Exact BigInt ERC-4626 virtual-offset LP share price & valuation
  const sharePrice = useMemo(() => {
    if (!poolState) return 1;
    return computeShareNavXlm(poolState.lp_xlm, poolState.lp_total_shares);
  }, [poolState]);

  const userLpValueXlm = useMemo(() => {
    if (!poolState || userLpShares <= 0n) return 0n;
    return computeRedeemAssets(userLpShares, poolState.lp_total_shares, poolState.lp_xlm);
  }, [poolState, userLpShares]);

  const maxWithdrawableXlm = useMemo(() => {
    if (!poolState) return 0n;
    return computeMaxWithdrawableLpXlm(
      userLpValueXlm,
      poolState.lp_xlm,
      poolState.total_exposure_xlm
    );
  }, [poolState, userLpValueXlm]);

  const maxWithdrawableShares = useMemo(() => {
    if (!poolState || userLpShares <= 0n) return 0n;
    if (maxWithdrawableXlm >= userLpValueXlm) return userLpShares;
    if (userLpValueXlm <= 0n) return 0n;
    return (userLpShares * maxWithdrawableXlm) / userLpValueXlm;
  }, [poolState, userLpShares, maxWithdrawableXlm, userLpValueXlm]);

  const tradeFeesXlm = useMemo(
    () => buckets.reduce((acc, b) => acc + b.cumulative_fees_xlm, 0n),
    [buckets]
  );
  const predFeesXlm = useMemo(
    () => predictions.reduce((acc, p) => acc + p.fee_xlm, 0n),
    [predictions]
  );
  const totalFeesXlm = tradeFeesXlm + predFeesXlm;

  // Honest dual-fee bar: never fabricate an 8% segment for 0.00 XLM fees!
  const tradeFeePct =
    totalFeesXlm === 0n
      ? 50
      : tradeFeesXlm === 0n
      ? 0
      : predFeesXlm === 0n
      ? 100
      : Math.max(4, Math.min(96, Number((tradeFeesXlm * 100n) / totalFeesXlm)));

  const parsedAmount = parsePositiveDecimal(amountInput);
  const amountStroops = parsedAmount.ok ? BigInt(Math.round(parsedAmount.value * 10_000_000)) : 0n;
  const parsedMux = parseMuxId(muxIdStr);

  const muxPreview = useMemo(() => {
    if (!parsedMux.ok) return null;
    try {
      return encodeMuxedContractW(contractId, parsedMux.value);
    } catch {
      return null;
    }
  }, [contractId, parsedMux]);

  const availableDepositStroops =
    userXlmBalance !== null && userXlmBalance > GAS_BUFFER_STROOPS
      ? userXlmBalance - GAS_BUFFER_STROOPS
      : 0n;

  const amountError = useMemo(() => {
    if (!amountTouched) return null;
    if (!parsedAmount.ok) return parsedAmount.error;
    if (side === "withdraw") {
      if (amountStroops > userLpShares) {
        return `Exceeds your ${formatXlm(userLpShares, 2)} LP share balance.`;
      }
      if (amountStroops > maxWithdrawableShares) {
        return `Exceeds idle buffer above 80% exposure cap (max ~${formatXlm(maxWithdrawableShares, 2)} sh).`;
      }
    }
    if (side === "deposit" && userXlmBalance !== null && amountStroops > availableDepositStroops) {
      return `Exceeds spendable balance (${formatXlm(availableDepositStroops, 2)} XLM after 2 XLM reserve).`;
    }
    return null;
  }, [
    amountTouched,
    parsedAmount,
    side,
    amountStroops,
    userLpShares,
    maxWithdrawableShares,
    userXlmBalance,
    availableDepositStroops,
  ]);

  const muxError = useMuxed && muxTouched && !parsedMux.ok ? parsedMux.error : null;

  const handleSideChange = (nextSide: "deposit" | "withdraw") => {
    setSide(nextSide);
    setAmountTouched(false);
    if (nextSide === "withdraw") {
      const cap = maxWithdrawableShares;
      if (cap > 0n) {
        const sh = Number(cap) / 10_000_000;
        setAmountInput(sh.toFixed(4).replace(/0+$/, "").replace(/\.$/, ""));
      } else {
        setAmountInput("0");
      }
    } else {
      setAmountInput("250");
    }
  };

  const applyPreset = (pct: number) => {
    setAmountTouched(false);
    if (side === "deposit") {
      const base = userXlmBalance !== null ? availableDepositStroops : 2_500_000_000n;
      const target = (base * BigInt(pct)) / 100n;
      const xlm = Number(target) / 10_000_000;
      setAmountInput(xlm > 0 ? xlm.toFixed(2).replace(/\.00$/, "") : "50");
    } else {
      const target = (maxWithdrawableShares * BigInt(pct)) / 100n;
      const sh = Number(target) / 10_000_000;
      setAmountInput(sh > 0 ? sh.toFixed(4).replace(/0+$/, "").replace(/\.$/, "") : "0");
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setAmountTouched(true);
    setMuxTouched(true);
    if (!parsedAmount.ok) return;
    if (side === "deposit") {
      if (useMuxed && !parsedMux.ok) return;
      onDepositLp(parsedAmount.value, useMuxed, parsedMux.ok ? parsedMux.value : 42n);
    } else {
      if (amountStroops <= 0n || amountStroops > maxWithdrawableShares) return;
      onWithdrawLp(amountStroops);
    }
  };

  const estTicketOut = useMemo(() => {
    if (!poolState || !parsedAmount.ok || amountStroops <= 0n) return "—";
    if (side === "deposit") {
      const minted = computeMintShares(amountStroops, poolState.lp_total_shares, poolState.lp_xlm);
      return `${formatXlm(minted, 2)} sh`;
    }
    const assets = computeRedeemAssets(amountStroops, poolState.lp_total_shares, poolState.lp_xlm);
    return `${formatXlm(assets, 2)} XLM`;
  }, [poolState, parsedAmount, amountStroops, side]);

  const accountedTotalXlm = poolState
    ? poolState.lp_xlm +
      poolState.total_bucket_xlm +
      poolState.total_prediction_xlm +
      poolState.fee_reserve_xlm +
      poolState.total_bonds_xlm
    : 0n;

  if (loading && !poolState) {
    return (
      <div className="workbench">
        <div className="stage">
          <div className="skeleton" style={{ height: "280px" }} />
          <div className="skeleton" style={{ height: "180px" }} />
        </div>
        <div className="ticket-col">
          <div className="skeleton" style={{ height: "380px" }} />
        </div>
      </div>
    );
  }

  return (
    <div className="workbench">
      {/* Left 65% Solvency & Yield Stage (Stage-on-Ground) */}
      <div className="stage">
        <section className="stage-section" aria-label="Unified Earn Pool solvency overview">
          <div className="verdict-head" style={{ marginBottom: "20px" }}>
            <div>
              <h1 className="verdict-title">
                <span>Unified Earn Pool</span>
                {conserved === true ? (
                  <span className="tag tag-long">
                    <CheckCircle2 size={12} aria-hidden="true" />
                    0-Stroop Conserved
                  </span>
                ) : conserved === false ? (
                  <span className="tag tag-short">Conservation Mismatch</span>
                ) : (
                  <span className="tag tag-neutral">Verifying…</span>
                )}
              </h1>
              <p className="verdict-sub">
                One shared liquidity pool backing leveraged tokens and prediction markets. 80% of all protocol fees accrue directly to LP share price.
              </p>
            </div>

            <div className="kpi-stack">
              <p className="kpi-value tnum">
                {poolState ? (
                  <SplitNumber value={formatXlm(poolState.lp_xlm, 2)} unit="XLM TVL" />
                ) : (
                  "—"
                )}
              </p>
              <div className="verdict-sub tnum">Share price: {sharePrice.toFixed(5)} XLM</div>
            </div>
          </div>

          {poolState && (
            <ExposureSafetyGauge
              lpXlm={poolState.lp_xlm}
              emaDepthXlm={poolState.ema_depth_xlm}
              totalExposureXlm={poolState.total_exposure_xlm}
            />
          )}

          <div style={{ marginTop: "20px", paddingTop: "16px", borderTop: "1px solid var(--border-subtle)" }}>
            <div className="row-between" style={{ fontSize: "13px" }}>
              <span style={{ fontWeight: 600 }}>Dual Fee Streams (80% to LPs)</span>
              <span className="tnum" style={{ color: "var(--ink-muted)" }}>
                Total accrued: <strong style={{ color: "var(--ink)" }}>{formatXlm(totalFeesXlm)} XLM</strong>
              </span>
            </div>
            <div className="dual-fee-bar" aria-hidden="true">
              {tradeFeePct > 0 && <div className="dual-fee-trade" style={{ width: `${tradeFeePct}%` }} />}
              {100 - tradeFeePct > 0 && (
                <div className="dual-fee-pred" style={{ width: `${100 - tradeFeePct}%` }} />
              )}
            </div>
            <div className="row-between" style={{ marginTop: "6px", fontSize: "12px", color: "var(--ink-muted)" }}>
              <span className="tnum">Leveraged Tokens: {formatXlm(tradeFeesXlm)} XLM</span>
              <span className="tnum">Prediction Markets: {formatXlm(predFeesXlm)} XLM</span>
            </div>
          </div>
        </section>

        {/* Active Bucket Exposure & NAV Breakdown Table */}
        {buckets.length > 0 && (
          <section className="panel" aria-label="Active leveraged token exposure breakdown">
            <h2 style={{ margin: "0 0 10px", fontSize: "15px", fontWeight: 700 }}>
              Active Bucket Exposure &amp; NAV
            </h2>
            <div className="data-table-wrap">
              <table className="data-table tnum">
                <thead>
                  <tr>
                    <th>Token</th>
                    <th>Leverage</th>
                    <th className="num">NAV (XLM)</th>
                    <th className="num">Backing</th>
                    <th className="num">Pool Exposure</th>
                    <th className="num">Fees</th>
                  </tr>
                </thead>
                <tbody>
                  {buckets.map((b) => {
                    const nav = computeShareNavXlm(b.bucket_xlm, b.total_shares);
                    const exp = bucketExposureXlm(b.bucket_xlm, b.target_lev, b.is_coin_margined);
                    const lev = Number(b.target_lev);
                    return (
                      <tr key={Number(b.id)}>
                        <td>
                          <span className="row-inline" style={{ gap: "7px", fontWeight: 700 }}>
                            <AssetBadge symbol={b.asset} size={20} />
                            <span>{b.name}</span>
                          </span>
                        </td>
                        <td>
                          <span className={lev < 0 ? "text-short" : "text-long"} style={{ fontWeight: 600 }}>
                            {lev > 0 ? `+${lev}x` : `${lev}x`}
                          </span>
                          {b.is_coin_margined && (
                            <span style={{ color: "var(--ink-muted)", fontSize: "11.5px", marginLeft: "5px" }}>
                              Coin
                            </span>
                          )}
                        </td>
                        <td className="num">{nav.toFixed(4)}</td>
                        <td className="num">{formatXlm(b.bucket_xlm, 1)} XLM</td>
                        <td className="num">{formatXlm(exp, 1)} XLM</td>
                        <td className="num">{formatXlm(b.cumulative_fees_xlm, 2)} XLM</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* 5-Bucket Conservation & CAP-0084 Ledger */}
        <section className="panel" aria-label="On-chain solvency and CAP-0084 ledger">
          <h2 style={{ margin: "0 0 10px", fontSize: "15px", fontWeight: 700 }}>
            0-Stroop Conservation &amp; CAP-0084 Ledger
          </h2>
          <div className="kv-list">
            <div className="kv-row">
              <span className="kv-label">Your LP Position</span>
              <span className="kv-val tnum">
                {formatXlm(userLpShares, 2)} sh ({formatXlm(userLpValueXlm, 2)} XLM)
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-label">Accounted Contract Balance (5 Buckets)</span>
              <span className="kv-val tnum">{formatXlm(accountedTotalXlm, 2)} XLM</span>
            </div>
            <div className="kv-row">
              <span className="kv-label">LP Pool + Leveraged Buckets</span>
              <span className="kv-val tnum">
                {poolState
                  ? `${formatXlm(poolState.lp_xlm, 1)} + ${formatXlm(poolState.total_bucket_xlm, 1)} XLM`
                  : "—"}
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-label">Predictions + Fee Reserve + Bonds</span>
              <span className="kv-val tnum">
                {poolState
                  ? `${formatXlm(poolState.total_prediction_xlm, 1)} + ${formatXlm(
                      poolState.fee_reserve_xlm,
                      2
                    )} + ${formatXlm(poolState.total_bonds_xlm, 0)} XLM`
                  : "—"}
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-label">Asymmetric EMA Depth Guard</span>
              <span className="kv-val tnum">
                {poolState ? `${formatXlm(poolState.ema_depth_xlm)} XLM` : "—"}
                {poolState && poolState.ema_depth_xlm < poolState.lp_xlm ? " (30m ramp)" : ""}
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-label">
                CAP-0084 Muxed Sub-Account #{parsedMux.ok ? parsedMux.value.toString() : "—"}
              </span>
              <span className="kv-val tnum">{formatXlm(muxLpTotal)} XLM routed</span>
            </div>
          </div>
          <p className="prose-note" style={{ marginTop: "14px", fontSize: "12.5px" }}>
            Testnet uses Native XLM SAC for frictionless 1-click verification. On Mainnet, the same Soroban SEP-41 token slot accepts yield-bearing tokenized T-Bills (such as BENJI or USDY) so idle liquidity earns baseline yield alongside trading and prediction fees.
          </p>
        </section>
      </div>

      {/* Right 35% Dimensional Deposit / Withdraw Ticket */}
      <aside className="ticket-col" aria-label="Earn Pool deposit and withdraw ticket">
        <div className="ticket-frame">
        <form className="ticket" onSubmit={handleSubmit} noValidate>
          <div className="seg-track" role="group" aria-label="Liquidity action">
            <button
              type="button"
              className="seg-btn seg-long interactive"
              aria-pressed={side === "deposit"}
              onClick={() => handleSideChange("deposit")}
            >
              Deposit XLM
            </button>
            <button
              type="button"
              className="seg-btn interactive"
              aria-pressed={side === "withdraw"}
              onClick={() => handleSideChange("withdraw")}
            >
              Withdraw
            </button>
          </div>

          <div className={`amount-box ${amountError ? "invalid" : ""}`}>
            <div className="amount-box-top">
              <label htmlFor="lp-amount-input">
                {side === "deposit" ? "Deposit Amount" : "LP Shares to Redeem"}
              </label>
              <span className="tnum">
                {side === "deposit"
                  ? `Wallet: ${userXlmBalance !== null ? `${formatXlm(userXlmBalance, 1)} XLM` : "Auto-funded on click"}`
                  : `Withdrawable: ${formatXlm(maxWithdrawableShares, 2)} sh`}
              </span>
            </div>
            <div className="amount-input-row">
              <input
                id="lp-amount-input"
                type="text"
                inputMode="decimal"
                className="amount-input tnum"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                onBlur={() => setAmountTouched(true)}
                aria-invalid={Boolean(amountError)}
                aria-describedby={amountError ? "lp-amount-err" : undefined}
              />
              <span className="amount-suffix">{side === "deposit" ? "XLM" : "SHARES"}</span>
            </div>
          </div>

          {amountError && (
            <div id="lp-amount-err" className="field-error">
              {amountError}
            </div>
          )}

          <div className="preset-row" role="group" aria-label="Amount percentage presets">
            {[25, 50, 75, 100].map((pct) => (
              <button
                key={pct}
                type="button"
                className="preset-btn interactive tnum"
                disabled={side === "withdraw" && maxWithdrawableShares <= 0n}
                onClick={() => applyPreset(pct)}
              >
                {pct === 100 ? "Max" : `${pct}%`}
              </button>
            ))}
          </div>

          {side === "deposit" && (
            <>
              <div className="check-row">
                <input
                  id="use-mux-cb"
                  type="checkbox"
                  checked={useMuxed}
                  onChange={(e) => setUseMuxed(e.target.checked)}
                />
                <label htmlFor="use-mux-cb" style={{ cursor: "pointer" }}>
                  Route via Protocol 30 CAP-0084 <span className="mono">W...</span> muxed address
                </label>
              </div>

              {useMuxed && (
                <div className="field-group">
                  <label className="field-label" htmlFor="mux-id-input">
                    Sub-Account Mux ID (u64)
                  </label>
                  <input
                    id="mux-id-input"
                    type="text"
                    inputMode="numeric"
                    className="field-input mono tnum"
                    value={muxIdStr}
                    onChange={(e) => onMuxIdChange(e.target.value)}
                    onBlur={() => setMuxTouched(true)}
                    aria-invalid={Boolean(muxError)}
                    aria-describedby={muxError ? "mux-id-err" : undefined}
                  />
                  {muxError ? (
                    <span id="mux-id-err" className="field-error">
                      {muxError}
                    </span>
                  ) : (
                    muxPreview && (
                      <span className="mono" style={{ fontSize: "11.5px", color: "var(--ink-muted)" }}>
                        Target: {middleTruncate(muxPreview, 12, 10)}
                      </span>
                    )
                  )}
                </div>
              )}
            </>
          )}

          {side === "withdraw" && pqLock?.locked && (
            <div className="row-inline" style={{ fontSize: "12.5px", color: "var(--pq)" }}>
              <Lock size={13} aria-hidden="true" />
              <span>PQ Vault armed — Withdraw auto-signs a 3,309 B ML-DSA-65 proof.</span>
            </div>
          )}

          <div className="kv-list">
            <div className="kv-row">
              <span className="kv-label">{side === "deposit" ? "Est. LP Shares" : "Est. XLM Returned"}</span>
              <span className="kv-val tnum">{estTicketOut}</span>
            </div>
            <div className="kv-row">
              <span className="kv-label">Max Withdrawable Now</span>
              <span className="kv-val tnum">{formatXlm(maxWithdrawableXlm, 2)} XLM</span>
            </div>
          </div>

          <button
            type="submit"
            className={`btn btn-lg interactive ${side === "deposit" ? "btn-long" : "btn-primary"}`}
            disabled={
              Boolean(busy) ||
              !parsedAmount.ok ||
              (side === "deposit" && useMuxed && !parsedMux.ok) ||
              (side === "withdraw" && (maxWithdrawableShares <= 0n || amountStroops > maxWithdrawableShares))
            }
          >
            <ShieldCheck size={16} aria-hidden="true" />
            {side === "deposit"
              ? busy === "Deposit Earn Pool"
                ? "Depositing…"
                : useMuxed
                ? "Deposit via CAP-0084 W..."
                : "Deposit XLM"
              : busy === "Withdraw Earn Pool"
              ? "Withdrawing…"
              : "Withdraw Liquidity"}
          </button>
        </form>
        <div className="ticket-tray-footer">
          <span>20% idle liquidity buffer</span>
          <span>CAP-0084 muxed ready</span>
        </div>
        </div>
      </aside>
    </div>
  );
};
