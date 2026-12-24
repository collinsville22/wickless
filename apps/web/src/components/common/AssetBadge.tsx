import React from "react";

interface AssetBadgeProps {
  symbol: string;
  size?: number;
}

/**
 * Monochrome Mineral Disc (Zero Rainbow Pastel Squares).
 * Unified #eeeeea circular disc + hairline ring + opaque #111113 vector symbol.
 */
export const AssetBadge: React.FC<AssetBadgeProps> = ({ symbol, size = 26 }) => {
  const sym = symbol.toUpperCase();

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      style={{ flexShrink: 0, display: "block" }}
    >
      <circle
        cx="14"
        cy="14"
        r="13.25"
        fill="#eeeeea"
        stroke="#dadad5"
        strokeWidth="1"
      />
      {sym === "BTC" ? (
        <g stroke="#111113" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
          <path d="M11 8.5v11M14.2 7.5v1.8M14.2 18.7v1.8M11 9.8h3.9a2 2 0 0 1 0 4.1H11m0 0h4.4a2.2 2.2 0 0 1 0 4.4H11" />
        </g>
      ) : sym === "ETH" ? (
        <g stroke="#111113" strokeWidth="1.5" strokeLinejoin="round">
          <path d="M14 6.8 9.6 14l4.4 2.5 4.4-2.5L14 6.8Z" fill="#111113" fillOpacity="0.09" />
          <path d="M9.8 16 14 21.2 18.2 16 14 18.4 9.8 16Z" />
        </g>
      ) : sym === "SOL" ? (
        <g fill="#111113">
          <path d="M9.6 9.5h9l-1.3 1.8h-9l1.3-1.8Z" />
          <path d="M8.3 13.1h9l1.3 1.8h-9l-1.3-1.8Z" />
          <path d="M9.6 16.7h9l-1.3 1.8h-9l1.3-1.8Z" />
        </g>
      ) : sym === "XLM" ? (
        <g stroke="#111113" strokeWidth="1.5" strokeLinecap="round">
          <circle cx="14" cy="14" r="4.4" />
          <path d="M7.6 16.6 20.4 10.4M7.6 18.8 20.4 12.6" />
        </g>
      ) : sym === "XAU" ? (
        <g stroke="#111113" strokeWidth="1.5" strokeLinejoin="round">
          <path d="M8.8 18.2 10.6 11.8h6.8l1.8 6.4H8.8Z" fill="#111113" fillOpacity="0.1" />
          <path d="M11.2 14.5h5.6" strokeLinecap="round" />
        </g>
      ) : (
        <text
          x="14"
          y="17"
          textAnchor="middle"
          fill="#111113"
          fontSize={sym.length >= 4 ? "7" : "8.5"}
          fontWeight="600"
          fontFamily="IBM Plex Mono, monospace"
        >
          {sym.slice(0, 4)}
        </text>
      )}
    </svg>
  );
};
