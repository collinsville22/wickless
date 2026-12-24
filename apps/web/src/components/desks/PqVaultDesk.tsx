import React, { useMemo, useState } from "react";
import { AlertTriangle, ChevronDown, ExternalLink, KeyRound, Lock, ShieldAlert, ShieldCheck, Unlock } from "lucide-react";
import { MorphButton } from "../ui/MorphButton";
import { RollingNumber } from "../ui/RollingNumber";
import { SmoothCollapse } from "../ui/SmoothCollapse";
import { formatCountdown, formatXlm } from "../../lib/format";
import {
  bytesEqual,
  EXPLORER_CONTRACT_BASE,
  PoolConfig,
  PoolState,
  PqVaultLock,
  readExistingPqPublicKey,
} from "../../lib/stellar";

interface PqVaultDeskProps {
  loading: boolean;
  pqLock: PqVaultLock | null;
  poolState: PoolState | null;
  poolConfig: PoolConfig | null;
  nowSec: number;
  busy: string | null;
  onEnablePqVault: () => void;
  onUnlockPqVault: () => void;
  onTestUnsignedRefusal: () => void;
  onTestCapRefusal: () => void;
}

function hexFingerprint(bytes: Uint8Array | null | undefined): string {
  if (!bytes || bytes.length === 0) return "Not generated";
  return (
    Array.from(bytes.slice(0, 8))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("") + "…"
  );
}

export const PqVaultDesk: React.FC<PqVaultDeskProps> = ({
  loading,
  pqLock,
  poolState,
  poolConfig,
  nowSec,
  busy,
  onEnablePqVault,
  onUnlockPqVault,
  onTestUnsignedRefusal,
  onTestCapRefusal,
}) => {
  const [configOpen, setConfigOpen] = useState<boolean>(false);

  const localPqPk = useMemo(() => readExistingPqPublicKey(), [pqLock]);
  const localFingerprint = hexFingerprint(localPqPk);
  const onChainFingerprint = pqLock?.pq_pk ? hexFingerprint(pqLock.pq_pk) : "None registered";
  const keyMatchesOnChain =
    !pqLock?.locked || (localPqPk !== null && bytesEqual(pqLock.pq_pk, localPqPk));

  const isLocked = Boolean(pqLock?.locked);
  const anomalyRemaining = poolConfig ? Number(poolConfig.anomaly_until) - nowSec : 0;
  const anomalyActive = anomalyRemaining > 0;

  const drawdownPct = useMemo(() => {
    if (!poolState || poolState.peak_lp_xlm_10m <= 0n) return 0;
    if (poolState.lp_xlm >= poolState.peak_lp_xlm_10m) return 0;
    return Number(((poolState.peak_lp_xlm_10m - poolState.lp_xlm) * 10_000n) / poolState.peak_lp_xlm_10m) / 100;
  }, [poolState]);

  if (loading && !poolConfig) {
    return (
      <div className="workbench">
        <div className="stage">
          <div className="skeleton" style={{ height: "200px" }} />
          <div className="skeleton" style={{ height: "64px" }} />
        </div>
        <div className="ticket-col">
          <div className="skeleton" style={{ height: "300px" }} />
        </div>
      </div>
    );
  }

  return (
    <div className="workbench">
      {/* Left 65% Stage-on-Ground */}
      <div className="stage">
        <section className="stage-section" aria-label="Post-Quantum ML-DSA-65 Vault Lock status">
          <div className="verdict-head" style={{ marginBottom: "18px" }}>
            <div style={{ display: "flex", gap: "14px", alignItems: "flex-start" }}>
              <svg
                width="42"
                height="42"
                viewBox="0 0 44 44"
                fill="none"
                aria-hidden="true"
                style={{ flexShrink: 0 }}
              >
                <rect
                  width="44"
                  height="44"
                  rx="11"
                  fill={isLocked ? "var(--pq-soft)" : "var(--surface-subtle)"}
                  stroke={isLocked ? "var(--pq-border)" : "var(--border-default)"}
                />
                <path
                  d="M16 20V16.5C16 13.46 18.46 11 21.5 11H22.5C25.54 11 28 13.46 28 16.5V20"
                  stroke={isLocked ? "#2147d8" : "#52525b"}
                  strokeWidth="2"
                  strokeLinecap="round"
                />
                <rect
                  x="13"
                  y="20"
                  width="18"
                  height="13"
                  rx="3.5"
                  stroke={isLocked ? "#2147d8" : "#52525b"}
                  strokeWidth="2"
                />
                <circle cx="22" cy="26.5" r="2" fill={isLocked ? "#2147d8" : "#52525b"} />
              </svg>

              <div style={{ minWidth: 0, flex: 1 }}>
                <h1 className="verdict-title">
                  <span>Quantum Vault Lock</span>
                  <span className={`tag ${isLocked ? "tag-pq" : "tag-neutral"}`}>
                    {isLocked ? "Protected" : "Off"}
                  </span>
                </h1>
                <p className="verdict-sub">
                  Optional quantum-safe 2FA lock for your funds. When on, withdrawals and token sales require your browser&apos;s NIST ML-DSA-65 key.
                </p>
              </div>
            </div>
          </div>

          {!keyMatchesOnChain && (
            <div className="receipt-toast refusal" style={{ marginBottom: "14px" }}>
              <div className="receipt-title">
                <AlertTriangle size={14} className="text-warn" aria-hidden="true" />
                <span>Browser PQ key differs from on-chain vault key</span>
              </div>
              <div className="receipt-detail">
                On-chain key (<span className="mono">{onChainFingerprint}</span>) does not match local key (
                <span className="mono">{localFingerprint}</span>).
              </div>
            </div>
          )}

          <div className="ledger-grid">
            <div>
              <div className="ledger-cell-label">Vault Key</div>
              <div className="ledger-cell-val mono" style={{ fontSize: "13px" }}>
                {onChainFingerprint}
              </div>
            </div>
            <div>
              <div className="ledger-cell-label">Signed Exits</div>
              <div className="ledger-cell-val">
                <RollingNumber value={pqLock ? pqLock.nonce.toString() : "0"} splitDecimals={false} />
              </div>
            </div>
            <div>
              <div className="ledger-cell-label">This Device</div>
              <div
                className={`ledger-cell-val ${isLocked && keyMatchesOnChain ? "text-long" : ""}`}
                style={{ fontSize: "13px" }}
              >
                {isLocked
                  ? keyMatchesOnChain
                    ? "Key matched"
                    : "Key mismatch"
                  : localPqPk
                  ? "Ready"
                  : "Creates on enable"}
              </div>
            </div>
          </div>

          {/* 4-Stage Ground-Integrated Verification Pipeline */}
          <div className="pq-pipeline" style={{ marginTop: "18px" }} aria-label="Quantum vault verification steps">
            <div className={`pq-stage ${isLocked ? "pq-stage--active" : ""}`}>
              <span className="pq-stage__num mono">01</span>
              <span className="pq-stage__title">Create Key</span>
              <span className="pq-stage__sub mono">Stays in browser</span>
            </div>
            <div className={`pq-stage ${isLocked ? "pq-stage--active" : ""}`}>
              <span className="pq-stage__num mono">02</span>
              <span className="pq-stage__title">Auto-Sign</span>
              <span className="pq-stage__sub mono">On every exit</span>
            </div>
            <div className={`pq-stage ${isLocked ? "pq-stage--active" : ""}`}>
              <span className="pq-stage__num mono">03</span>
              <span className="pq-stage__title">On-Chain Check</span>
              <span className="pq-stage__sub mono">Protocol 30 native</span>
            </div>
            <div className="pq-stage">
              <span className="pq-stage__num mono">04</span>
              <span className="pq-stage__title">Funds Released</span>
              <span className="pq-stage__sub mono">Replay-proof</span>
            </div>
          </div>
        </section>

        {/* Integrated On-Chain Security Test Strip */}
        <section className="stage-section" aria-label="Test on-chain security live">
          <div className="row-between" style={{ marginBottom: "8px" }}>
            <h2 style={{ margin: 0, fontSize: "15px", fontWeight: 560 }}>
              Test Security Live
            </h2>
          </div>
          <p className="prose-note" style={{ marginBottom: "14px" }}>
            Test live Soroban contract guards against the deployed Testnet contract and watch it reject unauthorized or over-cap calls.
          </p>
          <div className="row-inline">
            <MorphButton
              variant="refusal"
              size="md"
              pending={busy === "Test On-Chain Refusal"}
              pendingLabel="Testing block…"
              label="Test Blocked Withdrawal"
              icon={<ShieldAlert size={14} aria-hidden="true" />}
              disabled={Boolean(busy)}
              onClick={onTestUnsignedRefusal}
            />
            <MorphButton
              variant="refusal"
              size="md"
              pending={busy === "Test Cap Refusal"}
              pendingLabel="Testing cap…"
              label="Test Max-Cap Block"
              icon={<ShieldAlert size={14} aria-hidden="true" />}
              disabled={Boolean(busy)}
              onClick={onTestCapRefusal}
            />
          </div>
        </section>

        {/* Collapsed 1-Line Protocol Health Summary -> SmoothCollapse Protocol Specs */}
        <section aria-label="Live protocol health and specifications">
          <button
            type="button"
            className="disclosure-bar interactive"
            aria-expanded={configOpen}
            onClick={() => setConfigOpen((v) => !v)}
          >
            <span className="row-inline" style={{ gap: "8px" }}>
              <span
                className={`status-dot ${poolConfig?.paused || anomalyActive ? "warn" : "live"}`}
                aria-hidden="true"
              />
              <span className="tnum" style={{ color: "var(--ink)", fontWeight: 540 }}>
                {poolConfig?.paused
                  ? "Protocol Paused"
                  : anomalyActive
                  ? `Cooldown Active (${formatCountdown(anomalyRemaining)})`
                  : "System Healthy"}
              </span>
              <span className="mono" style={{ color: "var(--ink-muted)" }}>
                · {drawdownPct.toFixed(2)}% drawdown · 4 Oracle Contracts
              </span>
            </span>
            <span className="row-inline" style={{ gap: "4px" }}>
              <span>Protocol Specs</span>
              <ChevronDown
                size={13}
                style={{
                  transform: configOpen ? "rotate(180deg)" : "none",
                  transition: "transform 220ms var(--ease-out)",
                }}
                aria-hidden="true"
              />
            </span>
          </button>

          <SmoothCollapse open={configOpen}>
            <div className="panel" style={{ marginTop: "10px" }}>
              <div className="kv-list">
                <div className="kv-row">
                  <span className="kv-label">Algorithm</span>
                  <span className="kv-val mono">NIST FIPS 204 ML-DSA-65 (1,952 B PK · 3,309 B Sig · CAP-0087)</span>
                </div>
                <div className="kv-row">
                  <span className="kv-label">Host Function</span>
                  <span className="kv-val mono">env.crypto().ml_dsa_65_verify</span>
                </div>
                <div className="kv-row">
                  <span className="kv-label">10m Drawdown Limit</span>
                  <span className={`kv-val mono ${drawdownPct >= 5 ? "text-warn" : "text-long"}`}>
                    {drawdownPct.toFixed(2)}% / 8.00%
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-label">Max Oracle Spread</span>
                  <span className="kv-val mono">
                    {poolConfig
                      ? `${(Number(poolConfig.max_spread_bps) / 100).toFixed(2)}% (${poolConfig.max_spread_bps.toString()} bps)`
                      : "—"}
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-label">Max Staleness Window</span>
                  <span className="kv-val mono">
                    {poolConfig
                      ? `${poolConfig.max_stale_sec.toString()}s (RedStone heartbeat: 14,400s)`
                      : "—"}
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-label">Base Fee / Optimistic Bond</span>
                  <span className="kv-val mono">
                    {poolConfig
                      ? `${(Number(poolConfig.base_fee_bps) / 100).toFixed(2)}% · ${formatXlm(
                          poolConfig.bond_amount,
                          0
                        )} XLM (${poolConfig.challenge_window_sec.toString()}s)`
                      : "—"}
                  </span>
                </div>
                <div className="kv-row">
                  <span className="kv-label">Dispute Referees</span>
                  <span className="kv-val mono">
                    {poolConfig ? `${poolConfig.pq_referees.length} ML-DSA-65 keys (2-of-3)` : "—"}
                  </span>
                </div>
                {poolConfig && (
                  <>
                    <div className="kv-row">
                      <span className="kv-label">Reflector CEX / FX Oracles</span>
                      <span className="row-inline">
                        <a
                          href={`${EXPLORER_CONTRACT_BASE}${poolConfig.oracles.reflector_cex}`}
                          target="_blank"
                          rel="noreferrer"
                          className="link-inline mono"
                          style={{ fontSize: "12px" }}
                        >
                          CEX <ExternalLink size={11} aria-hidden="true" />
                        </a>
                        <a
                          href={`${EXPLORER_CONTRACT_BASE}${poolConfig.oracles.reflector_fx}`}
                          target="_blank"
                          rel="noreferrer"
                          className="link-inline mono"
                          style={{ fontSize: "12px" }}
                        >
                          FX <ExternalLink size={11} aria-hidden="true" />
                        </a>
                      </span>
                    </div>
                    <div className="kv-row">
                      <span className="kv-label">RedStone BTC / ETH Feeds</span>
                      <span className="row-inline">
                        <a
                          href={`${EXPLORER_CONTRACT_BASE}${poolConfig.oracles.redstone_btc}`}
                          target="_blank"
                          rel="noreferrer"
                          className="link-inline mono"
                          style={{ fontSize: "12px" }}
                        >
                          BTC <ExternalLink size={11} aria-hidden="true" />
                        </a>
                        <a
                          href={`${EXPLORER_CONTRACT_BASE}${poolConfig.oracles.redstone_eth}`}
                          target="_blank"
                          rel="noreferrer"
                          className="link-inline mono"
                          style={{ fontSize: "12px" }}
                        >
                          ETH <ExternalLink size={11} aria-hidden="true" />
                        </a>
                      </span>
                    </div>
                  </>
                )}
              </div>
            </div>
          </SmoothCollapse>
        </section>
      </div>

      {/* Right 35% Dimensional Vault Control Ticket */}
      <aside className="ticket-col" aria-label="Quantum Vault controls">
        <div className="ticket-frame">
          <div className="ticket">
            <div>
              <div className="row-between" style={{ marginBottom: "6px" }}>
                <span style={{ fontSize: "15px", fontWeight: 560 }}>Vault Protection</span>
                <KeyRound size={15} className={isLocked ? "text-pq" : ""} aria-hidden="true" />
              </div>
              <p className="prose-note" style={{ fontSize: "13px" }}>
                Requires your local quantum key before funds can leave your Earn Pool or Leveraged Tokens.
              </p>
            </div>

            <div className="kv-list">
              <div className="kv-row">
                <span className="kv-label">Protects</span>
                <span className="kv-val">LP Withdrawals &amp; Token Sales</span>
              </div>
              <div className="kv-row">
                <span className="kv-label">Standard</span>
                <span className="kv-val mono">NIST ML-DSA-65</span>
              </div>
            </div>

            {isLocked ? (
              <MorphButton
                variant="primary"
                size="lg"
                pending={busy === "Unlock PQ Vault"}
                pendingLabel="Verifying Key…"
                label="Disable Vault Lock"
                icon={<Unlock size={15} aria-hidden="true" />}
                disabled={Boolean(busy) || !keyMatchesOnChain}
                onClick={onUnlockPqVault}
              />
            ) : (
              <MorphButton
                variant="pq"
                size="lg"
                pending={busy === "Arm PQ Vault"}
                pendingLabel="Enabling Lock…"
                label="Enable Vault Lock"
                icon={<Lock size={15} aria-hidden="true" />}
                disabled={Boolean(busy)}
                onClick={onEnablePqVault}
              />
            )}

            <div className="row-inline" style={{ fontSize: "12px", color: "var(--ink-muted)" }}>
              <ShieldCheck size={13} aria-hidden="true" />
              <span>Private key never leaves this browser.</span>
            </div>
          </div>
          <div className="ticket-tray-footer">
            <span>Quantum-safe (FIPS 204)</span>
            <span>Non-custodial</span>
          </div>
        </div>
      </aside>
    </div>
  );
};
