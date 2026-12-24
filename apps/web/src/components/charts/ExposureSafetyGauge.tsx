import React from "react";
import { formatXlm } from "../../lib/format";
import { RollingNumber } from "../ui/RollingNumber";

interface ExposureSafetyGaugeProps {
  lpXlm: bigint;
  emaDepthXlm: bigint;
  totalExposureXlm: bigint;
}

export const ExposureSafetyGauge: React.FC<ExposureSafetyGaugeProps> = ({
  lpXlm,
  emaDepthXlm,
  totalExposureXlm,
}) => {
  // Matches contracts/wickless-pool/src/lib.rs: eff_depth = state.lp_xlm.min(state.ema_depth_xlm)
  const effectiveDepth = emaDepthXlm < lpXlm ? emaDepthXlm : lpXlm;
  const maxAllowedExposure = (effectiveDepth * 8000n) / 10000n;
  const rawPct =
    effectiveDepth > 0n ? Number((totalExposureXlm * 10000n) / effectiveDepth) / 100 : 0;
  const clampedPct = Math.max(0, Math.min(100, rawPct));
  const headroomXlm = maxAllowedExposure > totalExposureXlm ? maxAllowedExposure - totalExposureXlm : 0n;

  const tone = clampedPct >= 75 ? "danger" : clampedPct >= 60 ? "caution" : "safe";

  return (
    <div className="egauge">
      <div className="row-between" style={{ marginBottom: "8px" }}>
        <span className="ledger-cell-label">Pool Exposure Utilization</span>
        <span className="mono" style={{ fontSize: "13px", fontWeight: 540 }}>
          <RollingNumber value={rawPct.toFixed(1)} splitDecimals={false} />%{" "}
          <span style={{ color: "var(--ink-muted)", fontWeight: 450 }}>/ 80.0% cap</span>
        </span>
      </div>

      <div className="gauge-wrap">
        <span className="gauge-notch mono">80% Cap</span>
        <div
          className="gauge-track"
          role="meter"
          aria-label="Pool exposure against 80% safety cap"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Number(clampedPct.toFixed(1))}
          aria-valuetext={`${rawPct.toFixed(1)}% of pool depth`}
        >
          <div className={`gauge-fill ${tone}`} style={{ width: `${clampedPct}%` }} />
          <div className="gauge-buffer" title="20% reserved idle liquidity buffer" />
        </div>
        <div className="egauge__scale mono" aria-hidden="true">
          <span>0%</span>
          <span style={{ left: "40%" }}>40%</span>
          <span style={{ left: "80%" }}>80%</span>
          <span style={{ right: 0 }}>100%</span>
        </div>
      </div>

      <div className="row-between mono" style={{ marginTop: "10px", fontSize: "12px", color: "var(--ink-muted)" }}>
        <span>Active exposure {formatXlm(totalExposureXlm)} XLM</span>
        <span>
          Headroom <strong style={{ color: "var(--ink)", fontWeight: 560 }}>{formatXlm(headroomXlm)} XLM</strong>
        </span>
      </div>
    </div>
  );
};
