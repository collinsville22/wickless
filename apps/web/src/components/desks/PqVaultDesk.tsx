import React, { useMemo } from "react";
import { KeyRound, Lock, ShieldAlert, ShieldCheck, Unlock } from "lucide-react";
import { formatXlm } from "../../lib/format";
import { getOrCreatePqKeypair, PoolConfig, PqVaultLock } from "../../lib/stellar";

interface PqVaultDeskProps {
  loading: boolean;
  pqLock: PqVaultLock | null;
  poolConfig: PoolConfig | null;
  nowSec: number;
  busy: string | null;
  onEnablePqVault: () => void;
  onUnlockPqVault: () => void;
  onTestUnsignedRefusal: () => void;
  onTestCapRefusal: () => void;
}

export const PqVaultDesk: React.FC<PqVaultDeskProps> = ({
  loading,
  pqLock,
  poolConfig,
  nowSec,
  busy,
  onEnablePqVault,
  onUnlockPqVault,
  onTestUnsignedRefusal,
  onTestCapRefusal,
}) => {
  const localPqFingerprint = useMemo(() => {
    try {
      const kp = getOrCreatePqKeypair();
      return Array.from(kp.publicKey.slice(0, 8))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    } catch {
      return "—";
    }
  }, []);

  const isLocked = Boolean(pqLock?.locked);
  const anomalyActive = poolConfig ? Number(poolConfig.anomaly_until) > nowSec : false;

  if (loading && !poolConfig) {
    return (
      <div className="workbench">
        <div className="stage">
          <div className="skeleton" style={{ height: "220px" }} />
          <div className="skeleton" style={{ height: "240px" }} />
        </div>
        <div className="ticket-col">
          <div className="skeleton" style={{ height: "320px" }} />
        </div>
      </div>
    );
  }

  return (
    <div className="workbench">
      {/* Left 65% Security Status & Live Guardrails */}
      <div className="stage">
        <section className="panel" aria-label="Post-Quantum ML-DSA-65 Vault Lock status">
          <div className="verdict-head" style={{ marginBottom: "18px" }}>
            <div style={{ display: "flex", gap: "14px", alignItems: "flex-start" }}>
              {/* Crisp Geometric SVG Vault Lock Emblem */}
              <svg
                width="44"
                height="44"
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
                  stroke={isLocked ? "var(--pq)" : "var(--ink-secondary)"}
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
                <rect
                  x="13"
                  y="20"
                  width="18"
                  height="13"
                  rx="3.5"
                  stroke={isLocked ? "var(--pq)" : "var(--ink-secondary)"}
                  strokeWidth="2.2"
                />
                <circle cx="22" cy="26.5" r="2" fill={isLocked ? "var(--pq)" : "var(--ink-secondary)"} />
              </svg>

              <div>
                <h1 className="verdict-title">
                  <span>Post-Quantum Vault Lock</span>
                  <span className={`tag ${isLocked ? "tag-pq" : "tag-neutral"}`}>
                    {isLocked ? "Armed (ML-DSA-65)" : "Unlocked"}
                  </span>
                </h1>
                <p className="verdict-sub">
                  Optional NIST FIPS 204 ML-DSA-65 protection verified natively on Stellar Protocol 30 (CAP-0087). Zero KYC or gatekeepers.
                </p>
              </div>
            </div>
          </div>

          <div className="ledger-grid">
            <div>
              <div className="ledger-cell-label">Public Key / Signature</div>
              <div className="ledger-cell-val mono">1,952 B / 3,309 B</div>
            </div>
            <div>
              <div className="ledger-cell-label">On-Chain Nonce</div>
              <div className="ledger-cell-val mono tnum">{pqLock ? pqLock.nonce.toString() : "0"}</div>
            </div>
            <div>
              <div className="ledger-cell-label">Browser Key ID</div>
              <div className="ledger-cell-val mono">{localPqFingerprint}…</div>
            </div>
            <div>
              <div className="ledger-cell-label">Domain Context</div>
              <div className="ledger-cell-val mono" style={{ fontSize: "12.5px" }}>
                WICKLESS-V1-PQ-VAULT
              </div>
            </div>
          </div>
        </section>

        {/* Unified On-Chain Refusal Verification Tray */}
        <section className="panel" aria-label="On-chain refusal proofs">
          <div className="row-between" style={{ marginBottom: "10px" }}>
            <h2 style={{ margin: 0, fontSize: "15px", fontWeight: 700 }}>
              Live On-Chain Refusal Proofs
            </h2>
            <span className="tag tag-neutral">Real Testnet Rejections</span>
          </div>
          <p className="prose-note" style={{ marginBottom: "14px" }}>
            Verify that security guardrails are enforced directly inside the Soroban WASM contract, not just disabled in frontend buttons.
          </p>
          <div className="row-inline">
            <button
              type="button"
              className="btn btn-refusal interactive"
              disabled={Boolean(busy)}
              onClick={onTestUnsignedRefusal}
            >
              <ShieldAlert size={14} aria-hidden="true" />
              {busy === "Test On-Chain Refusal"
                ? "Verifying #15…"
                : "Test Unsigned Withdraw Refusal (#15)"}
            </button>
            <button
              type="button"
              className="btn btn-refusal interactive"
              disabled={Boolean(busy)}
              onClick={onTestCapRefusal}
            >
              <ShieldAlert size={14} aria-hidden="true" />
              {busy === "Test Cap Refusal"
                ? "Verifying #8…"
                : "Test 80% Exposure Cap Refusal (#8)"}
            </button>
          </div>
        </section>

        {/* Live get_config() Protocol Guardrails Table */}
        <section className="panel" aria-label="Live contract configuration parameters">
          <div className="row-between" style={{ marginBottom: "10px" }}>
            <h2 style={{ margin: 0, fontSize: "15px", fontWeight: 700 }}>
              Live Protocol Guardrails (<span className="mono">get_config</span>)
            </h2>
            <span className={`tag ${poolConfig?.paused || anomalyActive ? "tag-warn" : "tag-long"}`}>
              {poolConfig?.paused
                ? "Paused"
                : anomalyActive
                ? "Anomaly Cooldown"
                : "All Guardrails Nominal"}
            </span>
          </div>
          <div className="kv-list">
            <div className="kv-row">
              <span className="kv-label">Live Multi-Oracle Mode</span>
              <span className="kv-val">
                {poolConfig ? (poolConfig.oracles.use_live_oracles ? "Enabled (Reflector + RedStone)" : "Test Mode") : "—"}
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-label">Max Oracle Divergence Spread</span>
              <span className="kv-val tnum">
                {poolConfig ? `${(Number(poolConfig.max_spread_bps) / 100).toFixed(2)}% (${poolConfig.max_spread_bps.toString()} bps)` : "—"}
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-label">Max Oracle Staleness Window</span>
              <span className="kv-val tnum">
                {poolConfig ? `${poolConfig.max_stale_sec.toString()}s` : "—"}
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-label">Base Trading Fee</span>
              <span className="kv-val tnum">
                {poolConfig ? `${(Number(poolConfig.base_fee_bps) / 100).toFixed(2)}%` : "—"}
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-label">Optimistic Event Bond / Challenge Window</span>
              <span className="kv-val tnum">
                {poolConfig
                  ? `${formatXlm(poolConfig.bond_amount, 0)} XLM · ${poolConfig.challenge_window_sec.toString()}s`
                  : "—"}
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-label">Dispute Backstop Referees (ML-DSA-65)</span>
              <span className="kv-val tnum">
                {poolConfig ? `${poolConfig.pq_referees.length} keys (2-of-3 quorum)` : "—"}
              </span>
            </div>
          </div>
        </section>
      </div>

      {/* Right 35% Sticky PQ Key Control Ticket */}
      <aside className="ticket-col" aria-label="Post-Quantum Vault controls">
        <div className="ticket">
          <div>
            <div className="row-between" style={{ marginBottom: "6px" }}>
              <span style={{ fontSize: "15px", fontWeight: 700 }}>PQ Vault Key Control</span>
              <KeyRound size={15} className={isLocked ? "text-pq" : ""} aria-hidden="true" />
            </div>
            <p className="prose-note" style={{ fontSize: "13px" }}>
              When armed, every <span className="mono">withdraw_lp</span> and <span className="mono">sell_token</span> call requires a fresh 3,309-byte ML-DSA-65 signature verified by <span className="mono">env.crypto().ml_dsa_65_verify</span>.
            </p>
          </div>

          <div className="kv-list">
            <div className="kv-row">
              <span className="kv-label">Current Status</span>
              <span className={`kv-val ${isLocked ? "text-pq" : ""}`}>
                {isLocked ? "Armed & Enforced" : "Standard Ed25519 Only"}
              </span>
            </div>
            <div className="kv-row">
              <span className="kv-label">Replay Protection</span>
              <span className="kv-val mono tnum">Nonce #{pqLock ? pqLock.nonce.toString() : "0"}</span>
            </div>
            <div className="kv-row">
              <span className="kv-label">Guarded Methods</span>
              <span className="kv-val mono">withdraw_lp · sell_token</span>
            </div>
          </div>

          {isLocked ? (
            <button
              type="button"
              className="btn btn-lg btn-pq interactive"
              disabled={Boolean(busy)}
              onClick={onUnlockPqVault}
            >
              <Unlock size={16} aria-hidden="true" />
              {busy === "Unlock PQ Vault" ? "Verifying ML-DSA-65…" : "Sign & Unlock Vault (3,309 B)"}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-lg btn-pq interactive"
              disabled={Boolean(busy)}
              onClick={onEnablePqVault}
            >
              <Lock size={16} aria-hidden="true" />
              {busy === "Arm PQ Vault" ? "Arming Vault…" : "Arm ML-DSA-65 Vault Lock"}
            </button>
          )}

          <div className="row-inline" style={{ fontSize: "12px", color: "var(--ink-muted)" }}>
            <ShieldCheck size={14} aria-hidden="true" />
            <span>Your ML-DSA-65 private key stays in browser storage and never leaves your device.</span>
          </div>
        </div>
      </aside>
    </div>
  );
};
