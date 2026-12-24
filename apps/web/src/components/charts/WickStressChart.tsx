import React, { useId, useMemo, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { formatSmartUsdE7, formatSmartUsdNumber } from "../../lib/format";
import { clampWickPrice, computeBucketPnlDelta } from "../../lib/math";
import { StressReplayResult } from "../../lib/stellar";

type ScenarioId = "normal" | "wick18" | "cascade30";

interface ScenarioMeta {
  id: ScenarioId;
  longLabel: string;
  shortLabel: string;
  crashBps: number;
  // Spot multipliers (for Longs, downside wick; for Shorts, inverted to upside squeeze!)
  spotDeltaPct: number[];
  dtStepSec: number[];
}

const SCENARIO_SPECS: Record<ScenarioId, ScenarioMeta> = {
  normal: {
    id: "normal",
    longLabel: "Normal ±4%",
    shortLabel: "Normal ±4%",
    crashBps: 400,
    spotDeltaPct: [0, 0.8, 2.1, 1.2, -2.4, -4.0, -2.6, -0.7, 1.4, 2.8, 3.5],
    dtStepSec: [0, 2, 2, 2, 1, 2, 3, 6, 12, 15, 15],
  },
  wick18: {
    id: "wick18",
    longLabel: "-18% Flash Wick",
    shortLabel: "+18% Short Squeeze",
    crashBps: 1800,
    spotDeltaPct: [0, 0.2, -0.4, -1.6, -18.0, -8.5, -2.2, -0.6, 0.5, 1.2, 1.8],
    dtStepSec: [0, 2, 2, 2, 1, 2, 3, 6, 12, 15, 15],
  },
  cascade30: {
    id: "cascade30",
    longLabel: "-30% Cascade",
    shortLabel: "+30% Squeeze Cascade",
    crashBps: 3000,
    spotDeltaPct: [0, -0.6, -4.5, -16.0, -30.0, -21.5, -14.0, -8.8, -5.2, -3.0, -1.4],
    dtStepSec: [0, 2, 2, 2, 1, 2, 3, 6, 12, 15, 15],
  },
};

const TIME_TICKS = ["0s", "2s", "4s", "6s", "7s", "9s", "12s", "18s", "30s", "45s", "60s"];

export interface KeyedStressReplay {
  asset: string;
  crashBps: number;
  result: StressReplayResult;
}

interface WickStressChartProps {
  asset: string;
  spotPriceE7: bigint | null;
  targetLev: number;
  isCoinMargined: boolean;
  stressReplay: KeyedStressReplay | null;
  busy: boolean;
  onVerifyOnChain: (crashBps: number) => void;
}

export const WickStressChart: React.FC<WickStressChartProps> = ({
  asset,
  spotPriceE7,
  targetLev,
  isCoinMargined,
  stressReplay,
  busy,
  onVerifyOnChain,
}) => {
  const gradId = useId();
  const [scenarioId, setScenarioId] = useState<ScenarioId>("wick18");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const isShort = targetLev < 0;
  const spec = SCENARIO_SPECS[scenarioId];
  const baseSpotE7 = spotPriceE7 && spotPriceE7 > 0n ? spotPriceE7 : 470_000_000_000n;
  const baseSpotUsd = Number(baseSpotE7) / 1e7;

  // Dynamically compute exact Soroban math curves matching contracts/wickless-pool/src/math.rs!
  const { spotPath, wicklessPath, classicPath, liqIndex } = useMemo(() => {
    const dir = isShort ? -1 : 1; // Flip shock upward for Short tokens (short squeeze!)
    const spots = spec.spotDeltaPct.map((d) => 100 + dir * d);

    const wPath: number[] = [100];
    const cPath: number[] = [100];

    let curBucket = 10_000_000_000n; // 1000 XLM virtual reference
    let lastP = baseSpotE7;
    let emaP = baseSpotE7;
    const lpDepth = 100_000_000_000n;

    let classicAlive = true;
    let liqAt: number | null = null;
    const classicLev = isShort ? -5 : 5;

    for (let i = 1; i < spots.length; i++) {
      const rawP = BigInt(Math.max(1, Math.round((Number(baseSpotE7) * spots[i]) / 100)));
      const { safePrice, newEma } = clampWickPrice(rawP, lastP, emaP, BigInt(spec.dtStepSec[i]));
      const delta = computeBucketPnlDelta(
        curBucket,
        BigInt(targetLev),
        isCoinMargined,
        lastP,
        safePrice,
        lpDepth
      );
      curBucket = curBucket + delta;
      lastP = safePrice;
      emaP = newEma;
      wPath.push(Math.max(1, (Number(curBucket) / 10_000_000_000) * 100));

      // Classic 5x isolated perp (liquidated at >=80% margin loss -> <=20% equity)
      if (classicAlive) {
        const spotRetPct = spots[i] - 100;
        const eq = 100 + classicLev * spotRetPct;
        if (eq <= 20) {
          classicAlive = false;
          liqAt = i;
          cPath.push(0);
        } else {
          cPath.push(Math.min(135, eq));
        }
      } else {
        cPath.push(0);
      }
    }

    return { spotPath: spots, wicklessPath: wPath, classicPath: cPath, liqIndex: liqAt };
  }, [spec, baseSpotE7, targetLev, isCoinMargined, isShort]);

  const W = 620;
  const H = 228;
  const PAD = { top: 20, right: 16, bottom: 28, left: 42 };
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;

  const yMin = 0;
  const yMax = Math.max(125, ...spotPath, ...wicklessPath, ...classicPath) + 4;

  const xOf = (i: number) => PAD.left + (i / (spotPath.length - 1)) * plotW;
  const yOf = (v: number) => PAD.top + ((yMax - Math.max(yMin, Math.min(yMax, v))) / (yMax - yMin)) * plotH;

  const { spotD, wicklessD, wicklessAreaD, classicD } = useMemo(() => {
    const toPath = (vals: number[]) =>
      vals.map((v, i) => `${i === 0 ? "M" : "L"}${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`).join(" ");
    const wLine = toPath(wicklessPath);
    const wArea = `${wLine} L${xOf(wicklessPath.length - 1).toFixed(1)},${yOf(0).toFixed(1)} L${xOf(0).toFixed(1)},${yOf(0).toFixed(1)} Z`;
    return {
      spotD: toPath(spotPath),
      wicklessD: wLine,
      wicklessAreaD: wArea,
      classicD: toPath(classicPath),
    };
  }, [spotPath, wicklessPath, classicPath, yMax]);

  const activeIdx = hoverIdx ?? (liqIndex !== null ? liqIndex : spotPath.length - 1);
  const spotVal = spotPath[activeIdx];
  const spotUsdAtTick = (baseSpotUsd * spotVal) / 100;
  const wicklessVal = wicklessPath[activeIdx];
  const classicVal = classicPath[activeIdx];
  const classicDead = liqIndex !== null && activeIdx >= liqIndex;

  const scrubFromClientX = (svg: SVGSVGElement, clientX: number) => {
    const rect = svg.getBoundingClientRect();
    const relX = ((clientX - rect.left) / rect.width) * W;
    const clamped = Math.max(PAD.left, Math.min(W - PAD.right, relX));
    const idx = Math.round(((clamped - PAD.left) / plotW) * (spotPath.length - 1));
    setHoverIdx(idx);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      setHoverIdx((prev) => Math.max(0, (prev ?? activeIdx) - 1));
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      setHoverIdx((prev) => Math.min(spotPath.length - 1, (prev ?? activeIdx) + 1));
    } else if (e.key === "Home") {
      e.preventDefault();
      setHoverIdx(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setHoverIdx(spotPath.length - 1);
    }
  };

  const matchingReplay =
    stressReplay && stressReplay.asset === asset && stressReplay.crashBps === spec.crashBps
      ? stressReplay.result
      : null;

  const yGridTicks = [100, 75, 50, 25, 0];

  return (
    <div className="chart-wrap">
      <div className="chart-toolbar">
        <div className="seg-track seg-track-3" role="group" aria-label="Flash wick stress scenario">
          {(Object.values(SCENARIO_SPECS) as ScenarioMeta[]).map((s) => (
            <button
              key={s.id}
              type="button"
              className="seg-btn interactive"
              aria-pressed={scenarioId === s.id}
              onClick={() => {
                setScenarioId(s.id);
                setHoverIdx(null);
              }}
            >
              {isShort ? s.shortLabel : s.longLabel}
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
          <span>{busy ? "Verifying…" : "Verify On-Chain"}</span>
        </button>
      </div>

      <div className="row-between">
        <div className="chart-legend">
          <span className="legend-item">
            <span className="legend-swatch" style={{ background: "var(--long)" }} />
            WICKLESS {targetLev > 0 ? `+${targetLev}x` : `${targetLev}x`}:{" "}
            <strong className="tnum text-long">{wicklessVal.toFixed(1)}%</strong>
          </span>
          <span className="legend-item">
            <span className="legend-swatch" style={{ background: "var(--short)" }} />
            Classic {isShort ? "-5x" : "+5x"} Perp:{" "}
            <strong className="tnum text-short">
              {classicDead ? "Liquidated (0%)" : `${classicVal.toFixed(1)}%`}
            </strong>
          </span>
          <span className="legend-item">
            <span className="legend-swatch" style={{ background: "var(--ink-muted)" }} />
            {asset}: <strong className="tnum">{formatSmartUsdNumber(spotUsdAtTick)}</strong>
          </span>
        </div>
        <span className="mono tnum" style={{ fontSize: "11.5px", color: "var(--ink-muted)" }}>
          t = {TIME_TICKS[activeIdx]}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="chart-svg"
        tabIndex={0}
        role="img"
        aria-label={`${isShort ? spec.shortLabel : spec.longLabel} survival comparison: WICKLESS ${targetLev}x versus Classic 5x Perp. Use left and right arrow keys to inspect.`}
        onPointerMove={(e) => scrubFromClientX(e.currentTarget, e.clientX)}
        onPointerDown={(e) => scrubFromClientX(e.currentTarget, e.clientX)}
        onPointerLeave={() => setHoverIdx(null)}
        onKeyDown={handleKeyDown}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--long)" stopOpacity="0.14" />
            <stop offset="100%" stopColor="var(--long)" stopOpacity="0" />
          </linearGradient>
        </defs>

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

        <path d={wicklessAreaD} fill={`url(#${gradId})`} />

        <path
          d={spotD}
          fill="none"
          stroke="var(--ink-muted)"
          strokeWidth={1.4}
          strokeDasharray="4 4"
          opacity={0.7}
        />

        <path
          d={classicD}
          fill="none"
          stroke="var(--short)"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        <path
          d={wicklessD}
          fill="none"
          stroke="var(--long)"
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {liqIndex !== null && (
          <g transform={`translate(${xOf(liqIndex)}, ${yOf(0)})`}>
            <circle r="5.5" fill="var(--short)" stroke="var(--surface)" strokeWidth="2" />
            <text x="10" y="-6" fontSize="11" fontWeight="700" fill="var(--short)">
              ✕ Liquidated
            </text>
          </g>
        )}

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

      {matchingReplay && (
        <div className="kv-list" style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "8px" }}>
          <div className="kv-row">
            <span className="kv-label">
              On-Chain Replay ({formatSmartUsdE7(matchingReplay.start_price_e7)} →{" "}
              {formatSmartUsdE7(matchingReplay.crash_price_e7)})
            </span>
            <span className="kv-val tnum">
              <span className="text-long">
                WICKLESS 3x: {(Number(matchingReplay.wickless_3x_nav_bps) / 100).toFixed(2)}% NAV (Survived)
              </span>
              {" · "}
              <span className="text-short">
                Classic 5x:{" "}
                {matchingReplay.classic_5x_liquidated
                  ? "Liquidated (-100%)"
                  : `${(Number(matchingReplay.classic_5x_pnl_bps) / 100).toFixed(1)}%`}
              </span>
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
