import React from "react";
import { getAssetMeta } from "../../lib/assets";

interface AssetBadgeProps {
  symbol: string;
  size?: number;
}

const PALETTE: Record<string, { bg: string; fg: string; border: string }> = {
  BTC: { bg: "#fef3c7", fg: "#b45309", border: "#f5d08a" },
  ETH: { bg: "#eef2ff", fg: "#3730a3", border: "#c7d2fe" },
  SOL: { bg: "#ecfdf5", fg: "#047857", border: "#a7f3d0" },
  XLM: { bg: "#f2f1ec", fg: "#141413", border: "#d6d4cc" },
  XAU: { bg: "#fef3c7", fg: "#92400e", border: "#eab308" },
  EUR: { bg: "#eff6ff", fg: "#1d4ed8", border: "#bfdbfe" },
  GBP: { bg: "#f5f3ff", fg: "#6d28d9", border: "#ddd6fe" },
  CHF: { bg: "#fef2f2", fg: "#b91c1c", border: "#fecaca" },
};

export const AssetBadge: React.FC<AssetBadgeProps> = ({ symbol, size = 26 }) => {
  const sym = symbol.toUpperCase();
  const meta = getAssetMeta(sym);
  const style =
    PALETTE[sym] ??
    (meta.category === "fx"
      ? { bg: "#eff6ff", fg: "#1e40af", border: "#bfdbfe" }
      : { bg: "#f2f1ec", fg: "#3d3c39", border: "#d6d4cc" });

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      style={{ flexShrink: 0, display: "block" }}
    >
      <rect
        x="0.75"
        y="0.75"
        width="26.5"
        height="26.5"
        rx="7.5"
        fill={style.bg}
        stroke={style.border}
        strokeWidth="1.2"
      />
      {sym === "BTC" ? (
        <g stroke={style.fg} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M11 8v12M14.5 7v2M14.5 19v2M11 9.5h4.2a2.2 2.2 0 0 1 0 4.4H11m0 0h4.7a2.4 2.4 0 0 1 0 4.8H11" />
        </g>
      ) : sym === "ETH" ? (
        <g stroke={style.fg} strokeWidth="1.6" strokeLinejoin="round">
          <path d="M14 6.5 9.2 14.2 14 17l4.8-2.8L14 6.5Z" fill={style.fg} fillOpacity="0.14" />
          <path d="M9.4 16.2 14 21.5l4.6-5.3L14 18.8l-4.6-2.6Z" />
        </g>
      ) : sym === "SOL" ? (
        <g fill={style.fg}>
          <path d="M9.5 9.2h9.5l-1.5 2H8l1.5-2Z" />
          <path d="M8 13h9.5l1.5 2H9.5L8 13Z" />
          <path d="M9.5 16.8h9.5l-1.5 2H8l1.5-2Z" />
        </g>
      ) : sym === "XLM" ? (
        <g stroke={style.fg} strokeWidth="1.6" strokeLinecap="round">
          <circle cx="14" cy="14" r="4.8" />
          <path d="M7.2 16.8 20.8 10.2M7.2 19.2 20.8 12.6" />
        </g>
      ) : sym === "XAU" ? (
        <g stroke={style.fg} strokeWidth="1.6" strokeLinejoin="round">
          <path d="M8.5 18.5 10.5 11.5h7l2 7h-11Z" fill={style.fg} fillOpacity="0.18" />
          <path d="M11 14.5h6" strokeLinecap="round" />
        </g>
      ) : (
        <text
          x="14"
          y="17.2"
          textAnchor="middle"
          fill={style.fg}
          fontSize={sym.length >= 4 ? "7.5" : "9"}
          fontWeight="700"
          fontFamily="JetBrains Mono, monospace"
        >
          {sym.slice(0, 4)}
        </text>
      )}
    </svg>
  );
};
