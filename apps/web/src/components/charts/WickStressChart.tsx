import React, { useMemo, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { formatUsdE7 } from "../../lib/format";
import { StressReplayResult } from "../../lib/stellar";

type ScenarioId = "normal" | "wick18" | "cascade30";

interface ScenarioSpec {
  id: ScenarioId;
  label: string;
  crashBps: number;
  spotPath: number[]; // index 0..10 in % relative to 100
  wicklessPath: number[]; // equity % relative to 100 (slew-clamped 3x)
  classicPath: number[]; // equity % relative to 100 (5x perp, liq at -16% spot / <=20% margin)
  liqIndex: number | null;
}

const SCENARIOS: Record<ScenarioId, ScenarioSpec> = {
  normal: {
    id: "normal",
    label: "Normal ±4%",
    crashBps: 400,
    spotPath: [100, 100.8, 102.1, 101.2, 97.6, 96.0, 97.4, 99.3, 101.4, 102.8, 103.5],
    wicklessPath: [100, 102.4, 106.3, 103.6, 92.8, 88.0, 92.2, 97.9, 104.2, 108.4, 110.5],
    classicPath: [100, 104.0, 110.5, 106.0, 88.0, 80.0, 87.0, 96.5, 107.0, 114.0, 117.5],
    liqIndex: null,
  },
  wick18: {
    id: "wick18",
    label: "-18% Flash Wick",
    crashBps: 1800,
    spotPath: [100, 100.2, 99.6, 98.4, 82.0, 91.5, 97.8, 99.4, 100.5, 101.2, 101.8],
    wicklessPath: [100, 100.6, 98.8, 95.2, 85.0, 90.4, 95.8, 98.4, 101.2, 103.1, 104.6],
    classicPath: [100, 101.0, 98.0, 92.0, 0, 0, 0, 0, 0, 0, 0],
    liqIndex: 4,
  },
  cascade30: {
    id: "cascade30",
    label: "-30% Cascade",
    crashBps: 3000,
    spotPath: [100, 99.4, 95.5, 84.0, 70.0, 78.5, 86.0, 91.2, 94.8, 97.0, 98.6],
    wicklessPath: [100, 98.2, 87.0, 76.5, 70.0, 77.2, 84.6, 89.8, 93.4, 95.6, 97.2],
    classicPath: [100, 97.0, 77.5, 0, 0, 0, 0, 0, 0, 0, 0],
    liqIndex: 3,
  },
};

const TIME_TICKS = ["0s", "2s", "4s", "6s", "7s", "9s", "12s", "18s", "30s", "45s", "60s"];

interface WickStressChartProps {
  asset: string;
  spotPriceE7: bigint | null;
  targetLev: number;
  stressResult: StressReplayResult | null;
  busy: boolean;
  onVerifyOnChain: (crashBps: number) => void;
}

export const WickStressChart: React.FC<WickStressChartProps> = ({
  asset,
  spotPriceE7,
  targetLev,
  stressResult,
  busy,
  onVerifyOnChain,
}) => {
  const [scenarioId, setScenarioId] = useState<ScenarioId>("wick18");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const spec = SCENARIOS[scenarioId];

  const W = 620;
  const H = 228;
  const PAD = { top: 20, right: 16, bottom: 28, left: 42 };
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;

  const yMin = 0;
  const yMax = 122;

  const xOf = (i: number) => PAD.left + (i / (spec.spotPath.length - 1)) * plotW;
  const yOf = (v: number) => PAD.top + ((yMax - Math.max(yMin, Math.min(yMax, v))) / (yMax - yMin)) * plotH;

  const { spotD, wicklessD, wicklessAreaD, classicD } = useMemo(() => {
    const toPath = (vals: number[]) =>
      vals.map((v, i) => `${i === 0 ? "M" : "L"}${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`).join(" ");

    const wLine = toPath(spec.wicklessPath);
    const wArea = `${wLine} L${xOf(spec.wicklessPath.length - 1).toFixed(1)},${yOf(0).toFixed(1)} L${xOf(0).toFixed(
      1
    )},${yOf(0).toFixed(1)} Z`;

    return {
      spotD: toPath(spec.spotPath),
      wicklessD: wLine,
      wicklessAreaD: wArea,
      classicD: toPath(spec.classicPath),
    };
  }, [spec]);

  const activeIdx = hoverIdx ?? (spec.liqIndex !== null ? spec.liqIndex : spec.spotPath.length - 1);
  const spotVal = spec.spotPath[activeIdx];
  const wicklessVal = spec.wicklessPath[activeIdx];
  const classicVal = spec.classicPath[activeIdx];
  const classicDead = spec.liqIndex !== null && activeIdx >= spec.liqIndex;

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * W;
    const clamped = Math.max(PAD.left, Math.min(W - PAD.right, relX));
    const idx = Math.round(((clamped - PAD.left) / plotW) * (spec.spotPath.length - 1));
    setHoverIdx(idx);
  };

  const yGridTicks = [100, 75, 50, 25, 0];

  return (
    <div className="chart-wrap">
      <div className="chart-toolbar">
        <div className="seg-track seg-track-3" role="group" aria-label="Flash wick scenario">
          {(Object.values(SCENARIOS) as ScenarioSpec[]).map((s) => (
            <button
              key={s.id}
              type="button"
              className="seg-btn interactive"
              aria-pressed={scenarioId === s.id}
              onClick={() => setScenarioId(s.id)}
            >
              {s.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="btn btn-sm interactive"
          disabled={busy || !spotPriceE7}
          onClick={() => onVerifyOnChain(spec.crashBps)}
        >
          <ShieldCheck size={14} aria-hidden="true" />
          Verify On-Chain
        </button>
      </div>

      <div className="row-between">
        <div className="chart-legend">
          <span className="legend-item">
            <span className="legend-swatch" style={{ background: "var(--long)" }} />
            WICKLESS {Math.abs(targetLev)}x: <strong className="tnum text-long">{wicklessVal.toFixed(1)}%</strong>
          </span>
          <span className="legend-item">
            <span className="legend-swatch" style={{ background: "var(--short)" }} />
            Classic 5x Perp:{" "}
            <strong className="tnum text-short">{classicDead ? "Liquidated (0%)" : `${classicVal.toFixed(1)}%`}</strong>
          </span>
          <span className="legend-item">
            <span className="legend-swatch" style={{ background: "var(--ink-muted)" }} />
            {asset} Spot: <strong className="tnum">{spotVal.toFixed(1)}%</strong>
          </span>
        </div>
        <span className="mono tnum" style={{ fontSize: "12px", color: "var(--ink-muted)" }}>
          t = {TIME_TICKS[activeIdx]}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="chart-svg"
        role="img"
        aria-label={`${spec.label} survival comparison chart: WICKLESS ${Math.abs(targetLev)}x versus Classic 5x Perp`}
        onPointerMove={handlePointerMove}
        onPointerLeave={() => setHoverIdx(null)}
      >
        <defs>
          <linearGradient id="wicklessAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--long)" stopOpacity="0.14" />
            <stop offset="100%" stopColor="var(--long)" stopOpacity="0" />
          </linearGradient>
        </defs>

        {/* Horizontal Gridlines */}
        {yGridTicks.map((tick) => {
          const y = yOf(tick);
          return (
            <g key={tick}>
              <line
                x1={PAD.left}
                y1={y}
                x2={W - PAD.right}
                y2={y}
                stroke={tick === 100 ? "var(--border-strong)" : "var(--border-subtle)"}
                strokeWidth={1}
              />
              <text
                x={PAD.left - 8}
                y={y + 4}
                textAnchor="end"
                fontSize="11"
                fill="var(--ink-muted)"
                className="mono"
              >
                {tick}%
              </text>
            </g>
          );
        })}

        {/* X Axis Labels */}
        {[0, 2, 4, 6, 8, 10].map((idx) => (
          <text
            key={idx}
            x={xOf(idx)}
            y={H - 6}
            textAnchor="middle"
            fontSize="11"
            fill="var(--ink-muted)"
            className="mono"
          >
            {TIME_TICKS[idx]}
          </text>
        ))}

        {/* WICKLESS area fill */}
        <path d={wicklessAreaD} fill="url(#wicklessAreaGrad)" />

        {/* Underlying spot reference line */}
        <path
          d={spotD}
          fill="none"
          stroke="var(--ink-muted)"
          strokeWidth={1.5}
          strokeDasharray="4 4"
          opacity={0.7}
        />

        {/* Classic 5x Perp */}
        <path
          d={classicD}
          fill="none"
          stroke="var(--short)"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* WICKLESS slew-clamped curve */}
        <path
          d={wicklessD}
          fill="none"
          stroke="var(--long)"
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Classic Liquidation Marker */}
        {spec.liqIndex !== null && (
          <g transform={`translate(${xOf(spec.liqIndex)}, ${yOf(0)})`}>
            <circle r="5.5" fill="var(--short)" stroke="var(--surface)" strokeWidth="2" />
            <text
              x="10"
              y="-6"
              fontSize="11"
              fontWeight="700"
              fill="var(--short)"
            >
              ✕ Liquidated
            </text>
          </g>
        )}

        {/* Active Hover / Focal Crosshair */}
        <line
          x1={xOf(activeIdx)}
          y1={PAD.top}
          x2={xOf(activeIdx)}
          y2={H - PAD.bottom}
          stroke="var(--border-strong)"
          strokeWidth={1}
        />
        <circle
          cx={xOf(activeIdx)}
          cy={yOf(wicklessVal)}
          r="4.5"
          fill="var(--long)"
          stroke="var(--surface)"
          strokeWidth="2"
        />
        {!classicDead && (
          <circle
            cx={xOf(activeIdx)}
            cy={yOf(classicVal)}
            r="4"
            fill="var(--short)"
            stroke="var(--surface)"
            strokeWidth="2"
          />
        )}
      </svg>

      {stressResult && (
        <div className="kv-list" style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "8px" }}>
          <div className="kv-row">
            <span className="kv-label">On-Chain Replay ({formatUsdE7(stressResult.start_price_e7)} → {formatUsdE7(stressResult.crash_price_e7)})</span>
            <span className="kv-val tnum">
              <span className="text-long">
                WICKLESS 3x: {(Number(stressResult.wickless_3x_nav_bps) / 100).toFixed(2)}% NAV (Survived)
              </span>
              {" · "}
              <span className="text-short">
                Classic 5x: {stressResult.classic_5x_liquidated ? "Liquidated (-100%)" : `${(Number(stressResult.classic_5x_pnl_bps) / 100).toFixed(1)}%`}
              </span>
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
