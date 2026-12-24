import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { Activity } from "lucide-react";
import { getAssetMeta } from "../../lib/assets";
import { formatSmartUsdNumber } from "../../lib/format";
import { PoolConfig, PricePoint, readReflectorHistory } from "../../lib/stellar";
import { SlidingSegmented } from "../ui/SlidingSegmented";

type Timeframe = "2H" | "6H" | "24H";

export interface LiveScrubReadout {
  priceUsd: number;
  emaUsd: number | null;
  deltaPct: number;
  timeLabel: string;
}

interface LivePriceChartProps {
  asset: string;
  poolConfig: PoolConfig | null;
  chartModeControl: React.ReactNode;
  onScrubChange?: (readout: LiveScrubReadout | null) => void;
}

const SAMPLES = 48;

function computeEmaSeries(points: PricePoint[]): number[] {
  if (points.length === 0) return [];
  const out: number[] = [points[0].priceUsd];
  for (let i = 1; i < points.length; i++) {
    const dt = Math.max(1, points[i].timestamp - points[i - 1].timestamp);
    const alpha = dt / (300 + dt);
    out.push(out[i - 1] + (points[i].priceUsd - out[i - 1]) * alpha);
  }
  return out;
}

/**
 * Resample any series to a fixed SAMPLES=48 points and build a smooth Catmull-Rom cubic Bezier path
 * so CSS `transition: d` smoothly morphs between 2H / 6H / 24H datasets.
 */
function buildResampledSmoothPath(
  vals: number[],
  xStart: number,
  plotW: number,
  yOf: (v: number) => number
): string {
  if (vals.length < 2) return "";
  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < SAMPLES; i++) {
    const t = (i / (SAMPLES - 1)) * (vals.length - 1);
    const lo = Math.floor(t);
    const hi = Math.min(vals.length - 1, lo + 1);
    const f = t - lo;
    const v = vals[lo] + (vals[hi] - vals[lo]) * f;
    pts.push({ x: xStart + (i / (SAMPLES - 1)) * plotW, y: yOf(v) });
  }
  let d = `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C${cp1x.toFixed(1)},${cp1y.toFixed(1)} ${cp2x.toFixed(1)},${cp2y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`;
  }
  return d;
}

/** 24-step binary search on SVGPathElement.getPointAtLength() so the scrub dot rides the exact drawn curve */
function pointOnPathAtX(pathEl: SVGPathElement | null, targetX: number): { x: number; y: number } | null {
  if (!pathEl) return null;
  const total = pathEl.getTotalLength();
  if (!Number.isFinite(total) || total <= 0) return null;
  let lo = 0;
  let hi = total;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) * 0.5;
    const pt = pathEl.getPointAtLength(mid);
    if (pt.x < targetX) lo = mid;
    else hi = mid;
  }
  const res = pathEl.getPointAtLength((lo + hi) * 0.5);
  return { x: res.x, y: res.y };
}

function formatTickTime(tsSec: number): string {
  return new Date(tsSec * 1000).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

const TF_OPTIONS = [
  { value: "2H" as const, label: "2H" },
  { value: "6H" as const, label: "6H" },
  { value: "24H" as const, label: "24H" },
];

export const LivePriceChart: React.FC<LivePriceChartProps> = ({
  asset,
  poolConfig,
  chartModeControl,
  onScrubChange,
}) => {
  const gradId = useId();
  const pathRef = useRef<SVGPathElement | null>(null);
  const [tf, setTf] = useState<Timeframe>("2H");
  const [showEma, setShowEma] = useState<boolean>(true);
  const [points, setPoints] = useState<PricePoint[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [scrubPos, setScrubPos] = useState<{ x: number; y: number; visible: boolean }>({
    x: 0,
    y: 0,
    visible: false,
  });

  const prevAssetRef = useRef<string>(asset);
  const oracleId = useMemo(() => {
    if (!poolConfig) return null;
    return getAssetMeta(asset).source === "fx"
      ? poolConfig.oracles.reflector_fx
      : poolConfig.oracles.reflector_cex;
  }, [asset, poolConfig]);
  const poolConfigRef = useRef(poolConfig);
  poolConfigRef.current = poolConfig;

  useEffect(() => {
    let cancelled = false;
    if (prevAssetRef.current !== asset) {
      prevAssetRef.current = asset;
      setPoints([]);
    }
    setLoading(true);
    setScrubPos((p) => ({ ...p, visible: false }));
    onScrubChange?.(null);
    void readReflectorHistory(asset, tf, poolConfigRef.current)
      .then((pts) => {
        if (!cancelled) setPoints(pts);
      })
      .catch(() => {
        if (!cancelled) setPoints([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [asset, tf, oracleId]);

  const emaPoints = useMemo(() => computeEmaSeries(points), [points]);

  const W = 620;
  const H = 224;
  const PAD = { top: 16, right: 20, bottom: 26, left: 72 };
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;

  const { minY, maxY, pricePath, areaPath, emaPath, xOf, yOf } = useMemo(() => {
    if (points.length < 2) {
      return {
        minY: 0,
        maxY: 1,
        pricePath: "",
        areaPath: "",
        emaPath: "",
        xOf: () => PAD.left,
        yOf: () => PAD.top + plotH / 2,
      };
    }
    const vals = points.map((p) => p.priceUsd);
    const allVals = showEma ? [...vals, ...emaPoints] : vals;
    let lo = Math.min(...allVals);
    let hi = Math.max(...allVals);
    if (hi === lo) {
      const pad = hi * 0.002 || 0.01;
      lo -= pad;
      hi += pad;
    } else {
      const pad = (hi - lo) * 0.14;
      lo -= pad;
      hi += pad;
    }

    const xFn = (i: number) => PAD.left + (i / (points.length - 1)) * plotW;
    const yFn = (v: number) => PAD.top + ((hi - v) / (hi - lo)) * plotH;

    const pLine = buildResampledSmoothPath(vals, PAD.left, plotW, yFn);
    const aPath = `${pLine} L${(PAD.left + plotW).toFixed(1)},${(PAD.top + plotH).toFixed(1)} L${PAD.left.toFixed(1)},${(PAD.top + plotH).toFixed(1)} Z`;
    const eLine = buildResampledSmoothPath(emaPoints, PAD.left, plotW, yFn);

    return { minY: lo, maxY: hi, pricePath: pLine, areaPath: aPath, emaPath: eLine, xOf: xFn, yOf: yFn };
  }, [points, emaPoints, showEma, plotW, plotH]);

  const firstPt = points[0];
  const lastPt = points[points.length - 1];
  const periodDeltaPct =
    lastPt && firstPt && firstPt.priceUsd > 0
      ? ((lastPt.priceUsd - firstPt.priceUsd) / firstPt.priceUsd) * 100
      : 0;
  const strokeColor = periodDeltaPct >= 0 ? "var(--long)" : "var(--short)";

  const scrubAtSvgX = (svgX: number) => {
    if (points.length < 2 || !Number.isFinite(svgX)) return;
    const clampedX = Math.max(PAD.left, Math.min(PAD.left + plotW, svgX));
    const rawIdx = Math.round(((clampedX - PAD.left) / plotW) * (points.length - 1));
    const idx = Math.max(0, Math.min(points.length - 1, rawIdx));
    const pt = points[idx];
    if (!pt) return;
    const exact = pointOnPathAtX(pathRef.current, clampedX) ?? {
      x: clampedX,
      y: yOf(pt.priceUsd),
    };
    setScrubPos({ x: exact.x, y: exact.y, visible: true });

    const delta =
      firstPt && firstPt.priceUsd > 0 ? ((pt.priceUsd - firstPt.priceUsd) / firstPt.priceUsd) * 100 : 0;
    onScrubChange?.({
      priceUsd: pt.priceUsd,
      emaUsd: showEma ? emaPoints[idx] ?? null : null,
      deltaPct: delta,
      timeLabel: formatTickTime(pt.timestamp),
    });
  };

  const handlePointer = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((e.clientX - rect.left) / rect.width) * W;
    scrubAtSvgX(svgX);
  };

  const handleLeave = () => {
    // Fade out cleanly in place without snapping back to origin
    setScrubPos((p) => ({ ...p, visible: false }));
    onScrubChange?.(null);
  };

  const yTicks = [maxY, (maxY + minY) / 2, minY];
  const xTickIdxs =
    points.length >= 5
      ? [0, Math.floor(points.length * 0.33), Math.floor(points.length * 0.66), points.length - 1]
      : points.map((_, i) => i);

  return (
    <div className="chart-wrap">
      {/* Single unified 1-row chart control strip */}
      <div className="chart-toolbar">
        {chartModeControl}
        <div className="row-inline" style={{ gap: "8px" }}>
          <button
            type="button"
            className="ema-toggle interactive"
            aria-pressed={showEma}
            title="Visual 5-minute smoothing reference overlay (on-chain bucket EMA updates on every trade or sync)"
            onClick={() => setShowEma((v) => !v)}
          >
            <span className="ema-dash-swatch" aria-hidden="true" />
            <span>Wick Guard</span>
          </button>
          <SlidingSegmented
            options={TF_OPTIONS}
            value={tf}
            onChange={setTf}
            ariaLabel="Oracle history timeframe"
            size="sm"
          />
        </div>
      </div>

      {loading && points.length === 0 ? (
        <div className="skeleton" style={{ height: "224px", width: "100%" }} />
      ) : points.length < 2 ? (
        <div
          style={{
            height: "224px",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            flexDirection: "column",
            gap: "8px",
            color: "var(--ink-muted)",
            fontSize: "13px",
            background: "var(--surface)",
            border: "1px solid var(--border-subtle)",
            borderRadius: "var(--r-control)",
          }}
        >
          <Activity size={16} aria-hidden="true" />
          <span>No recent price history for {asset} in this timeframe.</span>
        </div>
      ) : (
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="chart-svg"
          role="img"
          aria-label={`${asset} live on-chain Reflector SEP-40 price history (${tf}).`}
          onPointerMove={handlePointer}
          onPointerDown={handlePointer}
          onPointerLeave={handleLeave}
        >
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={strokeColor} stopOpacity="0.055" />
              <stop offset="100%" stopColor={strokeColor} stopOpacity="0" />
            </linearGradient>
          </defs>

          {yTicks.map((tick, idx) => {
            const y = yOf(tick);
            return (
              <g key={idx}>
                <line
                  x1={PAD.left}
                  y1={y}
                  x2={W - PAD.right}
                  y2={y}
                  stroke="var(--border-subtle)"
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
                  {formatSmartUsdNumber(tick, true)}
                </text>
              </g>
            );
          })}

          {xTickIdxs.map((idx, tickPos) => (
            <text
              key={idx}
              x={xOf(idx)}
              y={H - 5}
              textAnchor={
                tickPos === 0 ? "start" : tickPos === xTickIdxs.length - 1 ? "end" : "middle"
              }
              fontSize="11"
              fill="var(--ink-muted)"
              className="mono"
            >
              {formatTickTime(points[idx].timestamp)}
            </text>
          ))}

          <path d={areaPath} fill={`url(#${gradId})`} className="chart-path-morph" />

          {showEma && (
            <path
              d={emaPath}
              fill="none"
              stroke="var(--pq)"
              strokeWidth={1.4}
              strokeDasharray="4 3"
              opacity={0.78}
              className="chart-path-morph"
            />
          )}

          <path
            ref={pathRef}
            d={pricePath}
            fill="none"
            stroke={strokeColor}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="chart-path-morph"
          />

          {/* Subtle live pulse on latest on-chain tick */}
          <circle
            cx={PAD.left + plotW}
            cy={yOf(lastPt.priceUsd)}
            r="4"
            fill={strokeColor}
            className="live-pulse"
            style={{ transition: "cy 520ms var(--ease-travel)" }}
          />

          {/* Continuous path-tracking scrub hairline & ringed dot */}
          <g className="chart-scrub-layer" style={{ opacity: scrubPos.visible ? 1 : 0 }}>
            <line
              x1={scrubPos.x}
              y1={PAD.top}
              x2={scrubPos.x}
              y2={H - PAD.bottom}
              stroke="var(--border-strong)"
              strokeWidth={1}
            />
            <circle
              cx={scrubPos.x}
              cy={scrubPos.y}
              r="4.5"
              fill={strokeColor}
              stroke="var(--surface)"
              strokeWidth="2"
            />
          </g>
        </svg>
      )}
    </div>
  );
};
