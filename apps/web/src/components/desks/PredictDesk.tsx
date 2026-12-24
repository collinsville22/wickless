import React, { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Clock, Gavel, Plus, ShieldAlert, X } from "lucide-react";
import { ProbabilitySplitBar } from "../charts/ProbabilitySplitBar";
import { RangeHistogram } from "../charts/RangeHistogram";
import { buildRangeLabels, formatCountdown, formatUsdE7, formatXlm } from "../../lib/format";
import { OracleQuote, PoolConfig, PredictionMarket } from "../../lib/stellar";
import { parsePositiveDecimal, validateEventTitle } from "../../lib/validators";

type MarketFilter = "all" | "binary" | "range" | "event";
type CreateKind = 0 | 1 | 2;

interface PredictDeskProps {
  loading: boolean;
  predictions: PredictionMarket[];
  quotes: Record<string, OracleQuote>;
  poolConfig: PoolConfig | null;
  userXlmBalance: bigint | null;
  nowSec: number;
  busy: string | null;
  onBet: (marketId: number, outcome: number, amountXlm: number) => void;
  onCreateMarket: (params: {
    kind: CreateKind;
    asset: string;
    title: string;
    thresholdsE7: bigint[];
    outcomeCount: number;
    durationSec: number;
  }) => Promise<boolean>;
  onResolvePrice: (marketId: number) => void;
  onProposeOutcome: (marketId: number, outcome: number) => void;
  onChallengeOutcome: (marketId: number) => void;
  onFinalizeOutcome: (marketId: number) => void;
  onClaimPayout: (marketId: number) => void;
  onRefundMarket: (marketId: number) => void;
}

const REFUND_GRACE_SEC = 86_400;

export const PredictDesk: React.FC<PredictDeskProps> = ({
  loading,
  predictions,
  quotes,
  poolConfig,
  userXlmBalance,
  nowSec,
  busy,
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
  const [selectedId, setSelectedId] = useState<number>(0);
  const [selectedOutcome, setSelectedOutcome] = useState<number>(0);
  const [betInput, setBetInput] = useState<string>("25");
  const [betTouched, setBetTouched] = useState<boolean>(false);

  // Create market drawer
  const [showCreate, setShowCreate] = useState<boolean>(false);
  const [createKind, setCreateKind] = useState<CreateKind>(0);
  const [createAsset, setCreateAsset] = useState<string>("BTC");
  const [createDurationSec, setCreateDurationSec] = useState<number>(300);
  const [strikeUsd, setStrikeUsd] = useState<string>("47000");
  const [rangeThresholdsStr, setRangeThresholdsStr] = useState<string>("45000, 47000, 49000");
  const [eventTitle, setEventTitle] = useState<string>("Will Stellar TVL pass $500M this quarter?");
  const [createTouched, setCreateTouched] = useState<boolean>(false);

  // Sync suggested strike/ranges when switching asset or opening drawer
  useEffect(() => {
    const q = quotes[createAsset];
    if (!q) return;
    const spot = Number(q.median_price_e7) / 10_000_000;
    if (!Number.isFinite(spot) || spot <= 0) return;
    const decimals = spot < 10 ? 4 : 0;
    setStrikeUsd(spot.toFixed(decimals));
    const low = (spot * 0.96).toFixed(decimals);
    const mid = spot.toFixed(decimals);
    const high = (spot * 1.04).toFixed(decimals);
    setRangeThresholdsStr(`${low}, ${mid}, ${high}`);
  }, [createAsset, showCreate]);

  const filteredMarkets = useMemo(() => {
    const list = [...predictions].reverse(); // newest first so newly created markets appear at top
    if (filter === "binary") return list.filter((m) => Number(m.kind) === 0);
    if (filter === "range") return list.filter((m) => Number(m.kind) === 1);
    if (filter === "event") return list.filter((m) => Number(m.kind) === 2);
    return list;
  }, [predictions, filter]);

  useEffect(() => {
    if (filteredMarkets.length > 0 && !filteredMarkets.some((m) => Number(m.id) === selectedId)) {
      setSelectedId(Number(filteredMarkets[0].id));
      setSelectedOutcome(0);
    }
  }, [filteredMarkets, selectedId]);

  const activeMarket = useMemo(
    () => filteredMarkets.find((m) => Number(m.id) === selectedId) ?? filteredMarkets[0] ?? null,
    [filteredMarkets, selectedId]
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

  const parsedBet = parsePositiveDecimal(betInput);
  const betError = betTouched && !parsedBet.ok ? parsedBet.error : null;

  const challengeWindowSec = Number(poolConfig?.challenge_window_sec ?? 60n);
  const bondAmountXlm = formatXlm(poolConfig?.bond_amount ?? 500_000_000n, 0);

  const handleSubmitBet = (e: React.FormEvent) => {
    e.preventDefault();
    setBetTouched(true);
    if (!activeMarket || !parsedBet.ok) return;
    onBet(Number(activeMarket.id), selectedOutcome, parsedBet.value);
  };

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
    // PriceRange: parse comma-separated ascending thresholds (1..=7 thresholds => 2..=8 outcomes)
    const parts = rangeThresholdsStr
      .split(",")
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n > 0);
    if (parts.length < 2 || parts.length > 7) {
      return "Enter 2 to 7 ascending USD thresholds separated by commas.";
    }
    for (let i = 1; i < parts.length; i++) {
      if (parts[i] <= parts[i - 1]) {
        return "Thresholds must be strictly ascending (e.g., 45000, 47000, 49000).";
      }
    }
    return null;
  }, [createTouched, createKind, eventTitle, strikeUsd, rangeThresholdsStr]);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateTouched(true);

    if (createKind === 0) {
      const s = parsePositiveDecimal(strikeUsd);
      if (!s.ok) return;
      const strikeE7 = BigInt(Math.round(s.value * 10_000_000));
      const ok = await onCreateMarket({
        kind: 0,
        asset: createAsset,
        title: `${createAsset} above ${formatUsdE7(strikeE7, s.value < 10 ? 4 : 0)}?`,
        thresholdsE7: [strikeE7],
        outcomeCount: 2,
        durationSec: createDurationSec,
      });
      if (ok) {
        setShowCreate(false);
        setCreateTouched(false);
      }
      return;
    }

    if (createKind === 1) {
      const parts = rangeThresholdsStr
        .split(",")
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isFinite(n) && n > 0);
      if (parts.length < 2 || parts.length > 7) return;
      for (let i = 1; i < parts.length; i++) {
        if (parts[i] <= parts[i - 1]) return;
      }
      const thresholdsE7 = parts.map((n) => BigInt(Math.round(n * 10_000_000)));
      const ok = await onCreateMarket({
        kind: 1,
        asset: createAsset,
        title: `${createAsset} settlement price range (${parts.length + 1} buckets)`,
        thresholdsE7,
        outcomeCount: parts.length + 1,
        durationSec: createDurationSec,
      });
      if (ok) {
        setShowCreate(false);
        setCreateTouched(false);
      }
      return;
    }

    const titleCheck = validateEventTitle(eventTitle);
    if (!titleCheck.ok) return;
    const ok = await onCreateMarket({
      kind: 2,
      asset: "EVENT",
      title: titleCheck.value,
      thresholdsE7: [],
      outcomeCount: 2,
      durationSec: createDurationSec,
    });
    if (ok) {
      setShowCreate(false);
      setCreateTouched(false);
    }
  };

  // Lifecycle state for the active market in the sticky right ticket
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
    const canRefund = !activeMarket.resolved && nowSec >= expiry + REFUND_GRACE_SEC;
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

  return (
    <div className="workbench">
      {/* Left 65% Market Feed */}
      <div className="stage">
        <div className="row-between">
          <div className="seg-track seg-track-4" role="group" aria-label="Filter prediction markets">
            {(
              [
                ["all", "All"],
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

          <button
            type="button"
            className="btn btn-sm interactive"
            aria-expanded={showCreate}
            onClick={() => setShowCreate((v) => !v)}
          >
            {showCreate ? <X size={13} aria-hidden="true" /> : <Plus size={13} aria-hidden="true" />}
            <span>{showCreate ? "Close" : "New Market"}</span>
          </button>
        </div>

        {showCreate && (
          <form className="drawer-panel" onSubmit={handleCreateSubmit} noValidate>
            <div className="row-between">
              <strong style={{ fontSize: "14px" }}>Create Permissionless Prediction Market</strong>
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
                    Oracle Asset
                  </label>
                  <select
                    id="pred-asset"
                    className="field-select"
                    value={createAsset}
                    onChange={(e) => setCreateAsset(e.target.value)}
                  >
                    <option value="BTC">BTC (Reflector + RedStone)</option>
                    <option value="ETH">ETH (Reflector + RedStone)</option>
                    <option value="XLM">XLM (Reflector)</option>
                    <option value="EUR">EUR (Reflector FX)</option>
                  </select>
                </div>
              )}

              {createKind === 0 && (
                <div className="field-group">
                  <label className="field-label" htmlFor="pred-strike">
                    Strike Price (USD)
                  </label>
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
                  <label className="field-label" htmlFor="pred-ranges">
                    Threshold Splits (USD, comma-separated)
                  </label>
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

            {parsedCreateError && <div className="field-error">{parsedCreateError}</div>}

            <div className="row-between">
              <span className="prose-note" style={{ fontSize: "12.5px" }}>
                {createKind === 2
                  ? `Anyone can propose after expiry with a ${bondAmountXlm} XLM bond + ${challengeWindowSec}s challenge window.`
                  : "Auto-settles permissionlessly from Reflector + RedStone median price with zero humans."}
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

            const statusTag = m.resolved ? (
              <span className="tag tag-long">
                Resolved: {labels[Number(m.winning_outcome)] ?? `#${Number(m.winning_outcome) + 1}`}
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

            // UMA 4-node stepper states for Bonded Event markets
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
                className={`market-row ${isSelected ? "selected" : ""}`}
                onClick={() => {
                  setSelectedId(id);
                  setSelectedOutcome(0);
                  setBetTouched(false);
                }}
              >
                <div className="market-row-head">
                  <div>
                    <h2 className="market-question">{m.title}</h2>
                    <div className="market-meta tnum" style={{ marginTop: "4px" }}>
                      <span>{kindLabel}</span>
                      <span>·</span>
                      <span>Pool {formatXlm(m.total_staked_xlm)} XLM</span>
                      <span>·</span>
                      <span>1% fee → LPs</span>
                    </div>
                  </div>
                  {statusTag}
                </div>

                {kind === 1 ? (
                  <RangeHistogram
                    thresholdsE7={m.thresholds_e7}
                    outcomeCount={Number(m.outcome_count)}
                    outcomeStakes={m.outcome_stakes}
                    spotPriceE7={quotes[m.asset]?.median_price_e7 ?? null}
                    selectedOutcome={isSelected ? selectedOutcome : null}
                    winningOutcome={m.resolved ? Number(m.winning_outcome) : null}
                    disabled={m.resolved}
                    onSelectOutcome={(idx) => {
                      setSelectedId(id);
                      setSelectedOutcome(idx);
                    }}
                  />
                ) : (
                  <ProbabilitySplitBar
                    labels={[labels[0] ?? "YES", labels[1] ?? "NO"]}
                    stakes={[m.outcome_stakes[0] ?? 0n, m.outcome_stakes[1] ?? 0n]}
                    selectedOutcome={isSelected ? selectedOutcome : null}
                    disabled={m.resolved}
                    onSelectOutcome={(idx) => {
                      setSelectedId(id);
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

      {/* Right 35% Sticky Bet & Settlement Ticket */}
      <aside className="ticket-col" aria-label="Prediction order and settlement ticket">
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

            {/* Case 1: Resolved -> Claim Payout */}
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
                      <span className="kv-val tnum">{formatUsdE7(activeMarket.resolved_price_e7)}</span>
                    </div>
                  )}
                  <div className="kv-row">
                    <span className="kv-label">Total Prize Pool</span>
                    <span className="kv-val tnum">{formatXlm(activeMarket.total_staked_xlm)} XLM</span>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-lg btn-long interactive"
                  disabled={Boolean(busy)}
                  onClick={() => onClaimPayout(Number(activeMarket.id))}
                >
                  <CheckCircle2 size={16} aria-hidden="true" />
                  {busy === "Claim Payout" ? "Claiming…" : "Claim Winning Payout"}
                </button>
              </>
            ) : activeState.expired ? (
              /* Case 2: Expired & Unresolved -> Live Settlement Lifecycle */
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
                  <div className="prose-note" style={{ fontSize: "13px", color: "var(--warn)" }}>
                    This proposal is disputed and awaits 2-of-3 Post-Quantum ML-DSA-65 referee arbitration (or 24h emergency refund).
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
              /* Case 3: Open for Betting */
              <form onSubmit={handleSubmitBet} noValidate style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
                <div className="field-group">
                  <label className="field-label" htmlFor="bet-outcome-select">
                    Selected Outcome
                  </label>
                  <select
                    id="bet-outcome-select"
                    className="field-select"
                    value={selectedOutcome}
                    onChange={(e) => setSelectedOutcome(Number(e.target.value))}
                  >
                    {activeLabels.map((lbl, idx) => (
                      <option key={idx} value={idx}>
                        {lbl} ({formatXlm(activeMarket.outcome_stakes[idx] ?? 0n, 0)} XLM)
                      </option>
                    ))}
                  </select>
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

                <div className="kv-list">
                  <div className="kv-row">
                    <span className="kv-label">Market Fee</span>
                    <span className="kv-val tnum">1.00% (80% to Earn Pool LPs)</span>
                  </div>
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
                  disabled={Boolean(busy) || !parsedBet.ok}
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
      </aside>
    </div>
  );
};
