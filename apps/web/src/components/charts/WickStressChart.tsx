import React, { useId, useMemo, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { formatSmartUsdE7, formatSmartUsdNumber } from "../../lib/format";
import { clampWickPrice, computeBucketPnlDelta } from "../../lib/math";
import { StressReplayResult } from "../../lib/stellar";
import { SlidingSegmented } from "../ui/SlidingSegmented";

type ScenarioId = "normal" | "wick18" | "cascade30";

interface ScenarioMeta {
  id: ScenarioId;
  longLabel: string;
  shortLabel: string;
  crashBps: number;
  spotDeltaPct: number[];
  dtStepSec: number[];
}

const SCENARIO_SPECS: Record<ScenarioId, ScenarioMeta> = {
  normal: {
    id: "normal",
    longLabel: "-4% Dip",
    shortLabel: "+4% Pop",
    crashBps: 400,
    spotDeltaPct: [0, 0.8, 2.1, 1.2, -2.4, -4.0, -2.6, -0.7, 1.4, 2.8, 3.5],
    dtStepSec: [0, 2, 2, 2, 1, 2, 3, 6, 12, 15, 15],
  },
  wick18: {
    id: "wick18",
    longLabel: "-18% Wick",
    shortLabel: "+18% Wick",
    crashBps: 1800,
    spotDeltaPct: [0, 0.2, -0.4, -1.6, -18.0, -8.5, -2.2, -0.6, 0.5, 1.2, 1.8],
    dtStepSec: [0, 2, 2, 2, 1, 2, 3, 6, 12, 15, 15],
  },
  cascade30: {
    id: "cascade30",
    longLabel: "-30% Crash",
    shortLabel: "+30% Squeeze",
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
  chartModeControl: React.ReactNode;
  stressReplay: KeyedStressReplay | null;
  busy: boolean;
  onVerifyOnChain: (crashBps: number) => void;
}

export const WickStressChart: React.FC<WickStressChartProps> = ({
  asset,
  spotPriceE7,
  targetLev,
  isCoinMargined,
  chartModeControl,
  stressReplay,
  busy,
  onVerifyOnChain,
}) => {
  const gradId = useId();
  const [scenarioId, setScenarioId] = useState<ScenarioId>("wick18");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const isShort = targetLev < 0;
  const spec = SCENARIO_SPECS[scenarioId];
  const hasLiveSpot = Boolean(spotPriceE7 && spotPriceE7 > 0n);
  const baseSpotE7 = hasLiveSpot ? (spotPriceE7 as bigint) : 0n;
  const baseSpotUsd = Number(baseSpotE7) / 1e7;

  const { spotPath, wicklessPath, classicPath, liqIndex } = useMemo(() => {
    const dir = isShort ? -1 : 1;
    const spots = spec.spotDeltaPct.map((d) => 100 + dir * d);

    const wPath: number[] = [100];
    const cPath: number[] = [100];

    if (baseSpotE7 <= 0n) {
      return { spotPath: spots, wicklessPath: wPath, classicPath: cPath, liqIndex: null };
    }

    let curBucket = 10_000_000_000n;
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
  const H = 224;
  const PAD = { top: 16, right: 12, bottom: 26, left: 42 };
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
    if (rect.width <= 0) return;
    const relX = ((clientX - rect.left) / rect.width) * W;
    if (!Number.isFinite(relX)) return;
    const clamped = Math.max(PAD.left, Math.min(W - PAD.right, relX));
    const rawIdx = Math.round(((clamped - PAD.left) / plotW) * (spotPath.length - 1));
    setHoverIdx(Math.max(0, Math.min(spotPath.length - 1, rawIdx)));
  };

  const scenarioOptions = useMemo(
    () =>
      (Object.values(SCENARIO_SPECS) as ScenarioMeta[]).map((s) => ({
        value: s.id,
        label: isShort ? s.shortLabel : s.longLabel,
      })),
    [isShort]
  );

  const matchingReplay =
    stressReplay && stressReplay.asset === asset && stressReplay.crashBps === spec.crashBps
      ? stressReplay.result
      : null;

  const yGridTicks = [100, 75, 50, 25, 0];

  return (
    <div className="chart-wrap">
      {/* Single unified 1-row chart control strip */}
      <div className="chart-toolbar">
        {chartModeControl}
        <div className="row-inline" style={{ gap: "8px" }}>
          <SlidingSegmented
            options={scenarioOptions}
            value={scenarioId}
            onChange={(next) => {
              setScenarioId(next);
              setHoverIdx(null);
            }}
            ariaLabel="Flash wick stress scenario"
            size="sm"
          />
          <button
            type="button"
            className="btn btn-sm interactive"
            data-leading="true"
            disabled={busy || !hasLiveSpot}
            title="Run canonical +3x Long 1-second crash check on live Stellar Testnet contract"
            onClick={() => onVerifyOnChain(spec.crashBps)}
          >
            <ShieldCheck size={13} aria-hidden="true" />
            <span>{busy ? "Verifying…" : "Verify On-Chain"}</span>
          </button>
        </div>
      </div>

      {!hasLiveSpot ? (
        <div
          style={{
            height: "224px",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "var(--ink-muted)",
            fontSize: "13px",
            background: "var(--surface)",
            border: "1px solid var(--border-subtle)",
            borderRadius: "var(--r-control)",
          }}
        >
          Waiting for live {asset} oracle quote…
        </div>
      ) : (
        <>
          {/* Single quiet readout line (deterministic client-side preview of exact contract math) */}
          <div className="row-between tnum" style={{ fontSize: "12px", color: "var(--ink-muted)" }}>
            <div className="row-inline" style={{ gap: "14px" }}>
              <span>
                WICKLESS {targetLev > 0 ? `+${targetLev}x` : `${targetLev}x`}:{" "}
                <strong className="mono text-long">{wicklessVal.toFixed(1)}%</strong>
              </span>
              <span>
                Classic {isShort ? "-5x" : "+5x"}:{" "}
                <strong className="mono text-short">
                  {classicDead ? "Liquidated" : `${classicVal.toFixed(1)}%`}
                </strong>
              </span>
              <span>
                {asset} <strong className="mono" style={{ color: "var(--ink)" }}>{formatSmartUsdNumber(spotUsdAtTick)}</strong>
              </span>
            </div>
            <span className="mono" title="Client-side contract math simulation; click Verify On-Chain for live Soroban execution">
              Sim · t = {TIME_TICKS[activeIdx]}
            </span>
          </div>

          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="chart-svg"
            role="img"
            aria-label={`${isShort ? spec.shortLabel : spec.longLabel} survival comparison: WICKLESS ${targetLev}x versus Classic 5x Perp.`}
            onPointerMove={(e) => scrubFromClientX(e.currentTarget, e.clientX)}
            onPointerDown={(e) => scrubFromClientX(e.currentTarget, e.clientX)}
            onPointerLeave={() => setHoverIdx(null)}
          >
            <defs>
              <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--long)" stopOpacity="0.055" />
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
                    stroke={tick === 100 ? "var(--border-default)" : "var(--border-subtle)"}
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
                y={H - 5}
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
              stroke="var(--ink-faint)"
              strokeWidth={1.3}
              strokeDasharray="4 4"
            />

            <path
              d={classicD}
              fill="none"
              stroke="var(--short)"
              strokeWidth={1.8}
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            <path
              d={wicklessD}
              fill="none"
              stroke="var(--long)"
              strokeWidth={2.2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {liqIndex !== null && (
              <g transform={`translate(${xOf(liqIndex)}, ${yOf(0)})`}>
                <circle r="4.5" fill="var(--short)" stroke="var(--surface)" strokeWidth="2" />
                <text
                  x={liqIndex >= 8 ? "-9" : "9"}
                  y="-6"
                  textAnchor={liqIndex >= 8 ? "end" : "start"}
                  fontSize="11"
                  fontWeight="600"
                  fill="var(--short)"
                >
                  Liquidated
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
                r="3.8"
                fill="var(--short)"
                stroke="var(--surface)"
                strokeWidth="2"
              />
            )}
          </svg>
        </>
      )}

      {matchingReplay && (
        <div className="kv-list" style={{ borderTop: "1px solid var(--border-subtle)", paddingTop: "8px" }}>
          <div className="kv-row">
            <span className="kv-label">
              Verified On-Chain (+3x Long -{spec.crashBps / 100}% Crash:{" "}
              {formatSmartUsdE7(matchingReplay.start_price_e7)} →{" "}
              {formatSmartUsdE7(matchingReplay.crash_price_e7)})
            </span>
            <span className="kv-val mono">
              <span className="text-long">
                WICKLESS {(Number(matchingReplay.wickless_3x_nav_bps) / 100).toFixed(2)}% NAV
              </span>
              {" · "}
              <span className="text-short">
                Classic 5x:{" "}
                {matchingReplay.classic_5x_liquidated
                  ? "Liquidated"
                  : `${((10_000 + Number(matchingReplay.classic_5x_pnl_bps)) / 100).toFixed(1)}% NAV`}
              </span>
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
