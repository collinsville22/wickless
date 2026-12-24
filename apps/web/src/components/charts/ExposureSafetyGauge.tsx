import React from "react";
import { formatXlm } from "../../lib/format";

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
  const effectiveDepth = emaDepthXlm > 0n && emaDepthXlm < lpXlm ? emaDepthXlm : lpXlm;
  const maxAllowedExposure = (effectiveDepth * 8000n) / 10000n;
  const rawPct =
    effectiveDepth > 0n ? Number((totalExposureXlm * 10000n) / effectiveDepth) / 100 : 0;
  const clampedPct = Math.max(0, Math.min(100, rawPct));
  const headroomXlm = maxAllowedExposure > totalExposureXlm ? maxAllowedExposure - totalExposureXlm : 0n;

  const tone = clampedPct >= 75 ? "danger" : clampedPct >= 60 ? "caution" : "safe";

  return (
    <div>
      <div className="row-between" style={{ marginBottom: "4px" }}>
        <span style={{ fontSize: "13px", fontWeight: 600 }}>Pool Exposure Safety Cap</span>
        <span className="mono tnum" style={{ fontSize: "13px", fontWeight: 700 }}>
          {rawPct.toFixed(1)}% / 80.0% max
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
          aria-valuenow={Number(rawPct.toFixed(1))}
        >
          <div className={`gauge-fill ${tone}`} style={{ width: `${clampedPct}%` }} />
          <div className="gauge-buffer" title="20% reserved idle liquidity buffer" />
        </div>
      </div>

      <div className="row-between" style={{ marginTop: "8px", fontSize: "12px", color: "var(--ink-muted)" }}>
        <span className="tnum">Active exposure: {formatXlm(totalExposureXlm)} XLM</span>
        <span className="tnum">
          Available headroom: <strong style={{ color: "var(--ink)" }}>{formatXlm(headroomXlm)} XLM</strong>
        </span>
      </div>
    </div>
  );
};
