import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { Activity } from "lucide-react";
import { getAssetMeta } from "../../lib/assets";
import { formatSmartUsdNumber } from "../../lib/format";
import { PoolConfig, PricePoint, readReflectorHistory } from "../../lib/stellar";
import { SlidingSegmented } from "../ui/SlidingSegmented";

type Timeframe = "2H" | "6H" | "24H";

export interface StrikeScrubReadout {
  priceUsd: number;
  timeLabel: string;
}

interface StrikePriceChartProps {
  asset: string;
  thresholdsE7: bigint[];
  poolConfig: PoolConfig | null;
  onScrubChange?: (readout: StrikeScrubReadout | null) => void;
}

const SAMPLES = 48;

const TF_OPTIONS = [
  { value: "2H" as const, label: "2H" },
  { value: "6H" as const, label: "6H" },
  { value: "24H" as const, label: "24H" },
];

function buildSmoothPath(vals: number[], xStart: number, plotW: number, yOf: (v: number) => number): string {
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

/**
 * Live Oracle Price Chart for Individual Prediction Markets:
 * Plots real on-chain Reflector SEP-40 history with horizontal dashed Strike / Range Threshold
 * lines overlaid directly on the SVG so traders see live price vs settlement target at a glance.
 */
export const StrikePriceChart: React.FC<StrikePriceChartProps> = ({
  asset,
  thresholdsE7,
  poolConfig,
  onScrubChange,
}) => {
  const gradId = useId();
  const pathRef = useRef<SVGPathElement | null>(null);
  const [tf, setTf] = useState<Timeframe>("2H");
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

  const thresholdsUsd = useMemo(
    () => thresholdsE7.map((t) => Number(t) / 1e7).filter((v) => Number.isFinite(v) && v > 0),
    [thresholdsE7]
  );

  const W = 620;
  const H = 228;
  const PAD = {
    top: 18,
    right: thresholdsUsd.length === 1 ? 116 : thresholdsUsd.length > 1 ? 88 : 20,
    bottom: 26,
    left: 72,
  };
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;

  const { minY, maxY, pricePath, areaPath, xOf, yOf } = useMemo(() => {
    if (points.length < 2) {
      return {
        minY: 0,
        maxY: 1,
        pricePath: "",
        areaPath: "",
        xOf: () => PAD.left,
        yOf: () => PAD.top + plotH / 2,
      };
    }
    const vals = points.map((p) => p.priceUsd);
    const allVals = [...vals, ...thresholdsUsd];
    let lo = Math.min(...allVals);
    let hi = Math.max(...allVals);
    if (hi === lo) {
      const pad = hi * 0.005 || 0.01;
      lo -= pad;
      hi += pad;
    } else {
      const pad = (hi - lo) * 0.14;
      lo -= pad;
      hi += pad;
    }

    const xFn = (i: number) => PAD.left + (i / (points.length - 1)) * plotW;
    const yFn = (v: number) => PAD.top + ((hi - v) / (hi - lo)) * plotH;

    const pLine = buildSmoothPath(vals, PAD.left, plotW, yFn);
    const aPath = `${pLine} L${(PAD.left + plotW).toFixed(1)},${(PAD.top + plotH).toFixed(1)} L${PAD.left.toFixed(1)},${(PAD.top + plotH).toFixed(1)} Z`;

    return { minY: lo, maxY: hi, pricePath: pLine, areaPath: aPath, xOf: xFn, yOf: yFn };
  }, [points, thresholdsUsd, plotW, plotH]);

  const lastPt = points[points.length - 1];
  const isAboveBinaryStrike =
    thresholdsUsd.length === 1 && lastPt ? lastPt.priceUsd >= thresholdsUsd[0] : true;
  const strokeColor =
    thresholdsUsd.length === 1
      ? isAboveBinaryStrike
        ? "var(--long)"
        : "var(--short)"
      : "var(--pq)";

  const handlePointer = (e: React.PointerEvent<SVGSVGElement>) => {
    if (points.length < 2) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((e.clientX - rect.left) / rect.width) * W;
    if (!Number.isFinite(svgX)) return;
    const clampedX = Math.max(PAD.left, Math.min(PAD.left + plotW, svgX));
    const rawIdx = Math.round(((clampedX - PAD.left) / plotW) * (points.length - 1));
    const idx = Math.max(0, Math.min(points.length - 1, rawIdx));
    const pt = points[idx];
    if (!pt) return;
    const exact = pointOnPathAtX(pathRef.current, clampedX) ?? { x: clampedX, y: yOf(pt.priceUsd) };
    setScrubPos({ x: exact.x, y: exact.y, visible: true });
    onScrubChange?.({
      priceUsd: pt.priceUsd,
      timeLabel: formatTickTime(pt.timestamp),
    });
  };

  const handleLeave = () => {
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
      <div className="chart-toolbar">
        <span className="mono" style={{ fontSize: "12px", color: "var(--ink-muted)" }} title="Live Reflector SEP-40 on-chain oracle history">
          Live Price · {thresholdsUsd.length === 1 ? "Target Line" : `${thresholdsUsd.length + 1} Zones`}
        </span>
        <SlidingSegmented
          options={TF_OPTIONS}
          value={tf}
          onChange={setTf}
          ariaLabel="Oracle price history timeframe"
          size="sm"
        />
      </div>

      {loading && points.length === 0 ? (
        <div className="skeleton" style={{ height: "228px", width: "100%" }} />
      ) : points.length < 2 ? (
        <div
          style={{
            height: "228px",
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
          <span>Historical oracle ticks unavailable for {asset} in this window.</span>
        </div>
      ) : (
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="chart-svg"
          role="img"
          aria-label={`${asset} live Reflector oracle chart with settlement threshold lines`}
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

          {/* Horizontal Dashed Strike / Range Threshold Lines */}
          {thresholdsUsd.map((th, idx) => (
            <line
              key={`line-${idx}`}
              x1={PAD.left}
              y1={yOf(th)}
              x2={W - PAD.right}
              y2={yOf(th)}
              stroke="var(--ink)"
              strokeWidth={1.2}
              strokeDasharray="4 4"
              opacity={0.55}
            />
          ))}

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

          <circle
            cx={PAD.left + plotW}
            cy={yOf(lastPt.priceUsd)}
            r="4"
            fill={strokeColor}
            className="live-pulse"
            style={{ transition: "cy 520ms var(--ease-travel)" }}
          />

          {/* Threshold badges in dedicated right gutter (zero overlap with curve, pulse, or scrub) */}
          {(() => {
            const minYPos = PAD.top + 10;
            const maxYPos = PAD.top + plotH - 10;
            const placed = thresholdsUsd
              .map((th, idx) => ({
                idx,
                lineY: yOf(th),
                label:
                  thresholdsUsd.length === 1
                    ? `Strike ${formatSmartUsdNumber(th, true)}`
                    : formatSmartUsdNumber(th, true),
              }))
              .sort((a, b) => a.lineY - b.lineY);
            const badgeYs: number[] = [];
            for (let i = 0; i < placed.length; i++) {
              const rawY = Math.max(minYPos, Math.min(maxYPos, placed[i].lineY));
              const prevY = i > 0 ? badgeYs[i - 1] : -999;
              badgeYs.push(Math.max(rawY, prevY + 20));
            }
            if (badgeYs.length > 0 && badgeYs[badgeYs.length - 1] > maxYPos) {
              badgeYs[badgeYs.length - 1] = maxYPos;
              for (let i = badgeYs.length - 2; i >= 0; i--) {
                if (badgeYs[i] > badgeYs[i + 1] - 20) {
                  badgeYs[i] = Math.max(minYPos, badgeYs[i + 1] - 20);
                }
              }
            }
            const plotRight = PAD.left + plotW;
            const badgeX = plotRight + 10;
            const maxBadgeW = Math.max(60, W - badgeX - 2);
            return placed.map((item, i) => {
              const badgeW = Math.min(maxBadgeW, Math.max(62, Math.round(item.label.length * 6.2 + 12)));
              const badgeY = badgeYs[i];
              return (
                <g key={`badge-${item.idx}`}>
                  <line
                    x1={plotRight}
                    y1={item.lineY}
                    x2={badgeX}
                    y2={badgeY}
                    stroke="var(--border-strong)"
                    strokeWidth={1}
                  />
                  <rect
                    x={badgeX}
                    y={badgeY - 9}
                    width={badgeW}
                    height="18"
                    rx="4"
                    fill="var(--surface)"
                    stroke="var(--border-default)"
                  />
                  <text
                    x={badgeX + badgeW / 2}
                    y={badgeY + 3}
                    textAnchor="middle"
                    fontSize="10"
                    fontWeight="600"
                    fill="var(--ink)"
                    className="mono"
                  >
                    {item.label}
                  </text>
                </g>
              );
            });
          })()}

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
