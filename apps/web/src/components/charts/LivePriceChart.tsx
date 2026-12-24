import React, { useEffect, useId, useMemo, useState } from "react";
import { Activity, Zap } from "lucide-react";
import { formatSmartUsdNumber } from "../../lib/format";
import { PoolConfig, PricePoint, readReflectorHistory } from "../../lib/stellar";

type Timeframe = "2H" | "6H" | "24H";

interface LivePriceChartProps {
  asset: string;
  poolConfig: PoolConfig | null;
  liveSpotE7: bigint | null;
  onSwitchToWickMode: () => void;
}

function computeEmaSeries(points: PricePoint[]): number[] {
  if (points.length === 0) return [];
  const out: number[] = [points[0].priceUsd];
  for (let i = 1; i < points.length; i++) {
    const dt = Math.max(1, points[i].timestamp - points[i - 1].timestamp);
    // Exact contracts/wickless-pool/src/math.rs 300s half-life alpha = dt / (300 + dt)
    const alpha = dt / (300 + dt);
    out.push(out[i - 1] + (points[i].priceUsd - out[i - 1]) * alpha);
  }
  return out;
}

function formatTickTime(tsSec: number, tf: Timeframe): string {
  const d = new Date(tsSec * 1000);
  if (tf === "24H") {
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
  }
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
}

export const LivePriceChart: React.FC<LivePriceChartProps> = ({
  asset,
  poolConfig,
  liveSpotE7,
  onSwitchToWickMode,
}) => {
  const gradId = useId();
  const [tf, setTf] = useState<Timeframe>("2H");
  const [showEma, setShowEma] = useState<boolean>(true);
  const [points, setPoints] = useState<PricePoint[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setHoverIdx(null);
    void readReflectorHistory(asset, tf, poolConfig)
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
  }, [asset, tf, poolConfig]);

  const emaPoints = useMemo(() => computeEmaSeries(points), [points]);

  const W = 620;
  const H = 228;
  const PAD = { top: 20, right: 16, bottom: 28, left: 66 };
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
    const allVals = showEma ? [...points.map((p) => p.priceUsd), ...emaPoints] : points.map((p) => p.priceUsd);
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

    const pLine = points.map((p, i) => `${i === 0 ? "M" : "L"}${xFn(i).toFixed(1)},${yFn(p.priceUsd).toFixed(1)}`).join(" ");
    const aPath = `${pLine} L${xFn(points.length - 1).toFixed(1)},${(PAD.top + plotH).toFixed(1)} L${xFn(0).toFixed(1)},${(PAD.top + plotH).toFixed(1)} Z`;
    const eLine = emaPoints.map((v, i) => `${i === 0 ? "M" : "L"}${xFn(i).toFixed(1)},${yFn(v).toFixed(1)}`).join(" ");

    return { minY: lo, maxY: hi, pricePath: pLine, areaPath: aPath, emaPath: eLine, xOf: xFn, yOf: yFn };
  }, [points, emaPoints, showEma, plotW, plotH]);

  const activeIdx = points.length > 0 ? Math.min(hoverIdx ?? points.length - 1, points.length - 1) : 0;
  const activePt = points[activeIdx];
  const firstPt = points[0];
  const activeEma = emaPoints[activeIdx];

  const periodDeltaPct =
    activePt && firstPt && firstPt.priceUsd > 0
      ? ((activePt.priceUsd - firstPt.priceUsd) / firstPt.priceUsd) * 100
      : 0;
  const isUp = periodDeltaPct >= 0;
  const strokeColor = isUp ? "var(--long)" : "var(--short)";

  const scrubFromClientX = (svg: SVGSVGElement, clientX: number) => {
    if (points.length < 2) return;
    const rect = svg.getBoundingClientRect();
    const relX = ((clientX - rect.left) / rect.width) * W;
    const clamped = Math.max(PAD.left, Math.min(W - PAD.right, relX));
    const idx = Math.round(((clamped - PAD.left) / plotW) * (points.length - 1));
    setHoverIdx(idx);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (points.length < 2) return;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      setHoverIdx((prev) => Math.max(0, (prev ?? points.length - 1) - 1));
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      setHoverIdx((prev) => Math.min(points.length - 1, (prev ?? points.length - 1) + 1));
    } else if (e.key === "Home") {
      e.preventDefault();
      setHoverIdx(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setHoverIdx(points.length - 1);
    }
  };

  const yTicks = [maxY, (maxY + minY) / 2, minY];
  const xTickIdxs =
    points.length >= 5
      ? [0, Math.floor(points.length * 0.33), Math.floor(points.length * 0.66), points.length - 1]
      : points.map((_, i) => i);

  return (
    <div className="chart-wrap">
      <div className="chart-toolbar">
        <div className="row-inline">
          <div className="seg-track seg-track-3" role="group" aria-label="On-chain oracle history timeframe">
            {(["2H", "6H", "24H"] as const).map((t) => (
              <button
                key={t}
                type="button"
                className="seg-btn interactive"
                aria-pressed={tf === t}
                onClick={() => setTf(t)}
              >
                {t}
              </button>
            ))}
          </div>
          <button
            type="button"
            className={`btn btn-sm interactive ${showEma ? "btn-primary" : ""}`}
            aria-pressed={showEma}
            onClick={() => setShowEma((v) => !v)}
          >
            300s EMA
          </button>
        </div>

        <button
          type="button"
          className="btn btn-sm btn-refusal interactive"
          onClick={onSwitchToWickMode}
        >
          <Zap size={13} aria-hidden="true" />
          <span>Replay Flash Wick vs 5x Perp</span>
        </button>
      </div>

      <div className="row-between">
        <div className="chart-legend">
          <span className="legend-item">
            <span className="legend-swatch" style={{ background: strokeColor }} />
            {asset} Oracle:{" "}
            <strong className="tnum">
              {activePt
                ? formatSmartUsdNumber(activePt.priceUsd)
                : liveSpotE7
                ? formatSmartUsdNumber(Number(liveSpotE7) / 1e7)
                : "—"}
            </strong>
            {points.length >= 2 && (
              <span className={`tnum ${isUp ? "text-long" : "text-short"}`} style={{ fontWeight: 700 }}>
                ({isUp ? "+" : ""}
                {periodDeltaPct.toFixed(2)}%)
              </span>
            )}
          </span>
          {showEma && activeEma !== undefined && (
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: "var(--pq)" }} />
              300s EMA: <strong className="tnum">{formatSmartUsdNumber(activeEma)}</strong>
            </span>
          )}
        </div>
        <span className="mono tnum" style={{ fontSize: "11.5px", color: "var(--ink-muted)" }}>
          {activePt
            ? `${formatTickTime(activePt.timestamp, tf)} · ${points.length} on-chain ticks`
            : loading
            ? "Loading Reflector SEP-40…"
            : "Reflector SEP-40"}
        </span>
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
            background: "var(--canvas)",
            borderRadius: "var(--r-control)",
          }}
        >
          <Activity size={18} aria-hidden="true" />
          <span>Live Reflector historical ticks unavailable for {asset} in this window.</span>
        </div>
      ) : (
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="chart-svg"
          tabIndex={0}
          role="img"
          aria-label={`${asset} live on-chain Reflector SEP-40 price history (${tf}). Use left and right arrow keys to inspect ticks.`}
          onPointerMove={(e) => scrubFromClientX(e.currentTarget, e.clientX)}
          onPointerDown={(e) => scrubFromClientX(e.currentTarget, e.clientX)}
          onPointerLeave={() => setHoverIdx(null)}
          onKeyDown={handleKeyDown}
        >
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={strokeColor} stopOpacity="0.14" />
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

          {xTickIdxs.map((idx) => (
            <text
              key={idx}
              x={xOf(idx)}
              y={H - 6}
              textAnchor="middle"
              fontSize="11"
              fill="var(--ink-muted)"
              className="mono"
            >
              {formatTickTime(points[idx].timestamp, tf)}
            </text>
          ))}

          <path d={areaPath} fill={`url(#${gradId})`} />

          {showEma && (
            <path
              d={emaPath}
              fill="none"
              stroke="var(--pq)"
              strokeWidth={1.6}
              strokeDasharray="4 3"
              opacity={0.85}
            />
          )}

          <path
            d={pricePath}
            fill="none"
            stroke={strokeColor}
            strokeWidth={2.3}
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* Live pulse on latest on-chain tick */}
          <circle
            cx={xOf(points.length - 1)}
            cy={yOf(points[points.length - 1].priceUsd)}
            r="4.5"
            fill={strokeColor}
            className="live-pulse"
          />

          {/* Active scrub crosshair */}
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
            cy={yOf(activePt.priceUsd)}
            r="4.5"
            fill={strokeColor}
            stroke="var(--surface)"
            strokeWidth="2"
          />
        </svg>
      )}
    </div>
  );
};
