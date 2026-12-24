import React, { useMemo, useState } from "react";
import { CheckCircle2, ChevronDown, Lock, ShieldCheck } from "lucide-react";
import { ExposureSafetyGauge } from "../charts/ExposureSafetyGauge";
import { AssetBadge } from "../common/AssetBadge";
import { MorphButton } from "../ui/MorphButton";
import { RollingNumber } from "../ui/RollingNumber";
import { SlidingSegmented } from "../ui/SlidingSegmented";
import { SlidingTabs } from "../ui/SlidingTabs";
import { SmoothCollapse } from "../ui/SmoothCollapse";
import { formatXlm, middleTruncate, stroopsToInputString } from "../../lib/format";
import {
  bucketExposureXlm,
  computeMaxWithdrawableLpXlm,
  computeMintShares,
  computeRedeemAssets,
  computeShareNavXlm,
  GAS_BUFFER_STROOPS,
  VIRTUAL_ASSETS,
  VIRTUAL_SHARES,
} from "../../lib/math";
import {
  bytesEqual,
  encodeMuxedContractW,
  LeverageBucket,
  PoolConfig,
  PoolState,
  PqVaultLock,
  PredictionMarket,
  readExistingPqPublicKey,
} from "../../lib/stellar";
import { parseMuxId, parsePositiveDecimal } from "../../lib/validators";

interface EarnDeskProps {
  loading: boolean;
  contractId: string;
  poolState: PoolState | null;
  poolConfig: PoolConfig | null;
  conserved: boolean | null;
  buckets: LeverageBucket[];
  predictions: PredictionMarket[];
  userLpShares: bigint;
  userXlmBalance: bigint | null;
  pqLock: PqVaultLock | null;
  muxIdStr: string;
  muxLpTotal: bigint | null;
  busy: string | null;
  onMuxIdChange: (next: string) => void;
  onJumpToBucket: (bucketId: number) => void;
  onDepositLp: (amountStroops: bigint, useMuxed: boolean, muxId: bigint) => void;
  onWithdrawLp: (shares: bigint) => void;
}

const AUDIT_TABS = [
  { id: "exposure" as const, label: "Active Markets" },
  { id: "solvency" as const, label: "Proof of Funds" },
];

const SIDE_OPTIONS = [
  { value: "deposit" as const, label: "Deposit XLM", tone: "long" as const },
  { value: "withdraw" as const, label: "Withdraw" },
];

export const EarnDesk: React.FC<EarnDeskProps> = ({
  loading,
  contractId,
  poolState,
  poolConfig,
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
  onJumpToBucket,
  onDepositLp,
  onWithdrawLp,
}) => {
  const [auditTab, setAuditTab] = useState<"exposure" | "solvency">("exposure");
  const [side, setSide] = useState<"deposit" | "withdraw">("deposit");
  const [amountInput, setAmountInput] = useState<string>("250");
  const [amountTouched, setAmountTouched] = useState<boolean>(false);
  const [useMuxed, setUseMuxed] = useState<boolean>(true);
  const [muxEditorOpen, setMuxEditorOpen] = useState<boolean>(false);
  const [muxTouched, setMuxTouched] = useState<boolean>(false);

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
    if (maxWithdrawableXlm <= 0n) return 0n;
    const den = poolState.lp_xlm + VIRTUAL_ASSETS;
    const maxByPool =
      den > 0n ? (maxWithdrawableXlm * (poolState.lp_total_shares + VIRTUAL_SHARES)) / den : 0n;
    return maxByPool < userLpShares ? maxByPool : userLpShares;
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

  const tradeFeePct =
    totalFeesXlm === 0n
      ? 50
      : tradeFeesXlm === 0n
      ? 0
      : predFeesXlm === 0n
      ? 100
      : Math.max(4, Math.min(96, Number((tradeFeesXlm * 100n) / totalFeesXlm)));

  const parsedAmount = parsePositiveDecimal(amountInput);
  const amountStroops = parsedAmount.ok ? parsedAmount.stroops : 0n;
  const parsedMux = parseMuxId(muxIdStr);

  const pqKeyMismatch =
    Boolean(pqLock?.locked) && !bytesEqual(pqLock?.pq_pk, readExistingPqPublicKey());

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
    if (!parsedAmount.ok) return amountTouched ? parsedAmount.error : null;
    if (side === "withdraw") {
      if (amountStroops > userLpShares) {
        return `Exceeds your ${formatXlm(userLpShares, 2)} LP balance.`;
      }
      if (amountStroops > maxWithdrawableShares) {
        return `Exceeds idle buffer above 80% exposure cap (max ~${formatXlm(maxWithdrawableShares, 2)} LP).`;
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

  const depositOverLimit =
    side === "deposit" &&
    parsedAmount.ok &&
    userXlmBalance !== null &&
    amountStroops > availableDepositStroops;

  const muxError = useMuxed && muxTouched && !parsedMux.ok ? parsedMux.error : null;

  const handleSideChange = (nextSide: "deposit" | "withdraw") => {
    setSide(nextSide);
    setAmountTouched(false);
    if (nextSide === "withdraw") {
      setAmountInput(stroopsToInputString(maxWithdrawableShares, 7));
    } else {
      setAmountInput("250");
    }
  };

  const applyPreset = (pct: number) => {
    setAmountTouched(false);
    if (side === "deposit") {
      if (userXlmBalance === null) return;
      const target = (availableDepositStroops * BigInt(pct)) / 100n;
      setAmountInput(stroopsToInputString(target, 2));
    } else {
      const target = (maxWithdrawableShares * BigInt(pct)) / 100n;
      setAmountInput(stroopsToInputString(target, pct === 100 ? 7 : 4));
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setAmountTouched(true);
    setMuxTouched(true);
    if (!parsedAmount.ok) return;
    if (side === "deposit") {
      if (Boolean(poolConfig?.paused) || depositOverLimit || (useMuxed && !parsedMux.ok)) return;
      onDepositLp(amountStroops, useMuxed, parsedMux.ok ? parsedMux.value : 42n);
    } else {
      if (pqKeyMismatch || amountStroops <= 0n || amountStroops > maxWithdrawableShares) return;
      onWithdrawLp(amountStroops);
    }
  };

  const estTicketOut = useMemo(() => {
    if (!poolState || !parsedAmount.ok || amountStroops <= 0n) return "—";
    if (side === "deposit") {
      const minted = computeMintShares(amountStroops, poolState.lp_total_shares, poolState.lp_xlm);
      return `${formatXlm(minted, 2)} LP`;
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
          <div className="skeleton" style={{ height: "240px" }} />
          <div className="skeleton" style={{ height: "180px" }} />
        </div>
        <div className="ticket-col">
          <div className="skeleton" style={{ height: "360px" }} />
        </div>
      </div>
    );
  }

  return (
    <div className="workbench">
      {/* Left 65% Stage-on-Ground */}
      <div className="stage">
        <section className="stage-section" aria-label="Unified Earn Pool solvency overview">
          <div className="verdict-head" style={{ marginBottom: "20px" }}>
            <div>
              <h1 className="verdict-title">
                <span>Earn Pool</span>
                {conserved === true ? (
                  <span
                    className="tag tag-long"
                    title="Verified live on-chain: 0-stroop exact balance conservation"
                  >
                    <CheckCircle2 size={11} aria-hidden="true" />
                    100% Backed
                  </span>
                ) : conserved === false ? (
                  <span className="tag tag-short">Mismatch</span>
                ) : null}
              </h1>
              <p className="verdict-sub">
                Deposit XLM to earn 80% of all trading &amp; prediction fees.
              </p>
            </div>

            <div className="kpi-stack">
              <p className="kpi-value">
                {poolState ? (
                  <RollingNumber value={formatXlm(poolState.lp_xlm, 2)} unit="XLM" />
                ) : (
                  "—"
                )}
              </p>
              <div className="verdict-sub mono">1 LP = {sharePrice.toFixed(4)} XLM</div>
            </div>
          </div>

          {poolState && (
            <ExposureSafetyGauge
              lpXlm={poolState.lp_xlm}
              emaDepthXlm={poolState.ema_depth_xlm}
              totalExposureXlm={poolState.total_exposure_xlm}
            />
          )}

          <div className="ledger-grid" style={{ marginTop: "18px" }}>
            <div>
              <div className="ledger-cell-label">Your Deposit</div>
              <div className="ledger-cell-val mono">{formatXlm(userLpValueXlm, 2)} XLM</div>
            </div>
            <div>
              <div className="ledger-cell-label">Fees Earned</div>
              <div className="ledger-cell-val mono">{formatXlm(totalFeesXlm, 2)} XLM</div>
            </div>
            <div>
              <div className="ledger-cell-label">Withdrawable Now</div>
              <div className="ledger-cell-val mono">{formatXlm(maxWithdrawableXlm, 1)} XLM</div>
            </div>
          </div>

          <div style={{ marginTop: "16px", paddingTop: "14px", borderTop: "1px solid var(--border-subtle)" }}>
            <div className="row-between" style={{ fontSize: "12.5px" }}>
              <span style={{ fontWeight: 540 }}>Fee Sources</span>
              <span className="mono" style={{ color: "var(--ink-muted)", fontSize: "11.5px" }}>
                Trades {formatXlm(tradeFeesXlm)} · Predictions {formatXlm(predFeesXlm)} XLM
              </span>
            </div>
            <div className="dual-fee-bar" aria-hidden="true">
              {tradeFeePct > 0 && <div className="dual-fee-trade" style={{ width: `${tradeFeePct}%` }} />}
              {100 - tradeFeePct > 0 && (
                <div className="dual-fee-pred" style={{ width: `${100 - tradeFeePct}%` }} />
              )}
            </div>
          </div>
        </section>

        {/* Consolidated Single Tabbed Lower Audit Region (No stacked white panels!) */}
        <section className="stage-section" aria-label="Pool exposure and solvency audit">
          <div style={{ marginBottom: "14px" }}>
            <SlidingTabs
              items={AUDIT_TABS}
              value={auditTab}
              onChange={setAuditTab}
              ariaLabel="Earn pool audit views"
              variant="underline"
            />
          </div>

          {auditTab === "exposure" ? (
            <div className="data-table-wrap">
              <table className="data-table tnum">
                <thead>
                  <tr>
                    <th>Token</th>
                    <th>Side</th>
                    <th className="num">Price</th>
                    <th className="num">Pool Size</th>
                    <th className="num">Open Interest</th>
                    <th className="num">Fees</th>
                  </tr>
                </thead>
                <tbody>
                  {buckets.map((b) => {
                    const nav = computeShareNavXlm(b.bucket_xlm, b.total_shares);
                    const exp = bucketExposureXlm(b.bucket_xlm, b.target_lev, b.is_coin_margined);
                    const lev = Number(b.target_lev);
                    return (
                      <tr
                        key={Number(b.id)}
                        tabIndex={0}
                        aria-label={`Trade ${b.name}`}
                        className="clickable-row"
                        title={`Trade ${b.name}`}
                        onClick={() => onJumpToBucket(Number(b.id))}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            onJumpToBucket(Number(b.id));
                          }
                        }}
                      >
                        <td>
                          <span className="row-inline" style={{ gap: "7px", fontWeight: 540 }}>
                            <AssetBadge symbol={b.asset} size={20} />
                            <span>{b.name}</span>
                          </span>
                        </td>
                        <td className="mono">
                          <span className={lev < 0 ? "text-short" : "text-long"}>
                            {lev > 0 ? `+${lev}x` : `${lev}x`}
                          </span>
                        </td>
                        <td className="num mono">{nav.toFixed(4)}</td>
                        <td className="num mono">{formatXlm(b.bucket_xlm, 1)} XLM</td>
                        <td className="num mono">{formatXlm(exp, 1)} XLM</td>
                        <td className="num mono">{formatXlm(b.cumulative_fees_xlm, 2)} XLM</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div>
              <div className="kv-list">
                <div className="kv-row">
                  <span className="kv-label">Total Accounted Funds</span>
                  <span className="kv-val mono">{formatXlm(accountedTotalXlm, 2)} XLM</span>
                </div>
                <div className="kv-row">
                  <span className="kv-label">LP + Leveraged Tokens</span>
                  <span className="kv-val mono">
                    {poolState
                      ? `${formatXlm(poolState.lp_xlm, 1)} + ${formatXlm(poolState.total_bucket_xlm, 1)} XLM`
                      : "—"}
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-label">Predictions + Fee Reserve + Bonds</span>
                  <span className="kv-val mono">
                    {poolState
                      ? `${formatXlm(poolState.total_prediction_xlm, 1)} + ${formatXlm(
                          poolState.fee_reserve_xlm,
                          2
                        )} + ${formatXlm(poolState.total_bonds_xlm, 0)} XLM`
                      : "—"}
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-label">Liquidity Ramp Guard (EMA)</span>
                  <span className="kv-val mono">
                    {poolState ? `${formatXlm(poolState.ema_depth_xlm)} XLM` : "—"}
                    {poolState && poolState.ema_depth_xlm < poolState.lp_xlm ? " (30m ramp)" : ""}
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-label">
                    Sub-Account #{parsedMux.ok ? parsedMux.value.toString() : "—"} (CAP-0084)
                  </span>
                  <span className="kv-val mono">
                    {muxLpTotal !== null ? `${formatXlm(muxLpTotal)} XLM routed` : "—"}
                  </span>
                </div>
              </div>
              <p className="prose-note" style={{ marginTop: "12px", fontSize: "12px" }}>
                Mainnet SEP-41 token slot supports yield-bearing tokenized T-Bills (e.g., BENJI / USDY) alongside live fee yield.
              </p>
            </div>
          )}
        </section>
      </div>

      {/* Right 35% Dimensional Deposit / Withdraw Ticket */}
      <aside className="ticket-col" aria-label="Earn Pool deposit and withdraw ticket">
        <div className="ticket-frame">
          <form className="ticket" onSubmit={handleSubmit} noValidate>
            <SlidingSegmented
              options={SIDE_OPTIONS}
              value={side}
              onChange={handleSideChange}
              ariaLabel="Liquidity action"
            />

            <div className={`amount-box ${amountError ? "invalid" : ""}`}>
              <div className="amount-box-top">
                <label htmlFor="lp-amount-input">
                  {side === "deposit" ? "You Deposit" : "LP Tokens to Withdraw"}
                </label>
                <span className="mono">
                  {side === "deposit"
                    ? userXlmBalance !== null
                      ? `Bal ${formatXlm(userXlmBalance, 1)} XLM`
                      : "Free demo XLM ready"
                    : `Avail ${formatXlm(maxWithdrawableShares, 2)} LP`}
                </span>
              </div>
              <div className="amount-input-row">
                <input
                  id="lp-amount-input"
                  type="text"
                  inputMode="decimal"
                  className="amount-input"
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  onBlur={() => setAmountTouched(true)}
                  aria-invalid={Boolean(amountError)}
                  aria-describedby={amountError ? "lp-amount-err" : undefined}
                />
                <span className="amount-suffix">{side === "deposit" ? "XLM" : "LP"}</span>
              </div>
            </div>

            {amountError && (
              <div id="lp-amount-err" className="field-error">
                {amountError}
              </div>
            )}

            <div className="preset-row" role="group" aria-label="Quick amount presets">
              {side === "deposit" && userXlmBalance === null
                ? ["25", "50", "100", "250"].map((v) => (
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
                      disabled={side === "withdraw" && maxWithdrawableShares <= 0n}
                      onClick={() => applyPreset(pct)}
                    >
                      {pct === 100 ? "Max" : `${pct}%`}
                    </button>
                  ))}
            </div>

            {/* Compact 1-Line CAP-0084 Progressive Disclosure (Enabled by default!) */}
            {side === "deposit" && (
              <div>
                <button
                  type="button"
                  className="disclosure-bar interactive"
                  aria-expanded={muxEditorOpen}
                  onClick={() => setMuxEditorOpen((v) => !v)}
                >
                  <span style={{ fontSize: "12.5px" }}>
                    {useMuxed
                      ? `Advanced Routing (Sub-Account #${parsedMux.ok ? parsedMux.value.toString() : "—"})`
                      : "Direct Deposit"}
                  </span>
                  <span className="row-inline" style={{ gap: "4px", color: "var(--ink-muted)" }}>
                    <span>Edit</span>
                    <ChevronDown
                      size={13}
                      style={{
                        transform: muxEditorOpen ? "rotate(180deg)" : "none",
                        transition: "transform 220ms var(--ease-out)",
                      }}
                      aria-hidden="true"
                    />
                  </span>
                </button>
                <SmoothCollapse open={muxEditorOpen}>
                  <div style={{ paddingTop: "10px", display: "flex", flexDirection: "column", gap: "10px" }}>
                    <div className="check-row">
                      <input
                        id="use-mux-cb"
                        type="checkbox"
                        checked={useMuxed}
                        onChange={(e) => setUseMuxed(e.target.checked)}
                      />
                      <label htmlFor="use-mux-cb" style={{ cursor: "pointer", fontSize: "12.5px" }}>
                        Use muxed sub-account (<span className="mono">CAP-0084 W...</span>)
                      </label>
                    </div>
                    {useMuxed && (
                      <div className="field-group">
                        <label className="field-label" htmlFor="mux-id-input">
                          Sub-Account ID
                        </label>
                        <input
                          id="mux-id-input"
                          type="text"
                          inputMode="numeric"
                          className="field-input mono"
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
                            <span className="mono" style={{ fontSize: "11px", color: "var(--ink-muted)" }}>
                              {middleTruncate(muxPreview, 12, 10)}
                            </span>
                          )
                        )}
                      </div>
                    )}
                  </div>
                </SmoothCollapse>
              </div>
            )}

            {side === "deposit" && Boolean(poolConfig?.paused) && (
              <div className="field-error" role="alert">
                Protocol deposits are temporarily paused. Withdrawals remain open.
              </div>
            )}

            {side === "withdraw" && pqLock?.locked && (
              <div
                className="row-inline"
                style={{ fontSize: "12px", color: pqKeyMismatch ? "var(--short)" : "var(--pq)" }}
              >
                <Lock size={12} aria-hidden="true" />
                <span>
                  {pqKeyMismatch
                    ? "Vault key mismatch — unlock from the browser that enabled this lock."
                    : "Vault locked — Withdraw auto-signs your quantum key."}
                </span>
              </div>
            )}

            <div className="kv-list">
              <div className="kv-row">
                <span className="kv-label">You Receive</span>
                <span className="kv-val mono">{estTicketOut}</span>
              </div>
              {side === "deposit" ? (
                <div className="kv-row">
                  <span className="kv-label">LP Fee Share</span>
                  <span className="kv-val mono text-long">80% of all fees</span>
                </div>
              ) : (
                <div className="kv-row">
                  <span className="kv-label">Withdraw Limit</span>
                  <span className="kv-val mono">{formatXlm(maxWithdrawableXlm, 2)} XLM</span>
                </div>
              )}
            </div>

            <MorphButton
              type="submit"
              variant={side === "deposit" ? "long" : "primary"}
              size="lg"
              pending={
                (side === "deposit" && busy === "Deposit Earn Pool") ||
                (side === "withdraw" && busy === "Withdraw Earn Pool")
              }
              pendingLabel={side === "deposit" ? "Depositing…" : "Withdrawing…"}
              label={side === "deposit" ? "Deposit XLM" : "Withdraw XLM"}
              icon={<ShieldCheck size={15} aria-hidden="true" />}
              disabled={
                Boolean(busy) ||
                !parsedAmount.ok ||
                (side === "deposit" &&
                  (Boolean(poolConfig?.paused) || depositOverLimit || (useMuxed && !parsedMux.ok))) ||
                (side === "withdraw" &&
                  (pqKeyMismatch || maxWithdrawableShares <= 0n || amountStroops > maxWithdrawableShares))
              }
            />
          </form>
          <div className="ticket-tray-footer">
            <span>80% of all fees</span>
            <span>20% instant-exit reserve</span>
          </div>
        </div>
      </aside>
    </div>
  );
};
