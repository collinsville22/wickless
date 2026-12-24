export function formatXlm(stroops: bigint, decimals = 2): string {
  const neg = stroops < 0n;
  const abs = neg ? -stroops : stroops;
  const whole = abs / 10_000_000n;
  if (decimals <= 0) {
    const sign = neg && whole > 0n ? "-" : "";
    return `${sign}${whole.toLocaleString()}`;
  }
  const frac = (abs % 10_000_000n).toString().padStart(7, "0").slice(0, decimals);
  const isAllZero = whole === 0n && /^0+$/.test(frac);
  const sign = neg && !isAllZero ? "-" : "";
  return `${sign}${whole.toLocaleString()}.${frac}`;
}

/**
 * Truncates stroops DOWN to a plain decimal string (never rounds up past balance).
 * Safe to write directly into numeric <input> fields for Max / 25% / 50% / 100% presets.
 */
export function stroopsToInputString(stroops: bigint, maxDecimals = 4): string {
  if (stroops <= 0n) return "0";
  const whole = stroops / 10_000_000n;
  const d = Math.max(0, Math.min(7, maxDecimals));
  if (d === 0) return whole.toString();
  const frac = (stroops % 10_000_000n).toString().padStart(7, "0").slice(0, d).replace(/0+$/, "");
  return frac.length > 0 ? `${whole.toString()}.${frac}` : whole.toString();
}

export function formatUsdE7(priceE7: bigint, decimals = 2): string {
  const neg = priceE7 < 0n;
  const abs = neg ? -priceE7 : priceE7;
  const whole = abs / 10_000_000n;
  if (decimals <= 0) {
    const sign = neg && whole > 0n ? "-" : "";
    return `${sign}$${whole.toLocaleString()}`;
  }
  const frac = (abs % 10_000_000n).toString().padStart(7, "0").slice(0, decimals);
  const isAllZero = whole === 0n && /^0+$/.test(frac);
  const sign = neg && !isAllZero ? "-" : "";
  return `${sign}$${whole.toLocaleString()}.${frac}`;
}

/**
 * Adaptive USD precision so sub-$10 assets (XLM $0.1142, EUR $1.0684, ARS $0.0006)
 * never truncate to "$0" while large prices ($47,159) stay compact.
 */
export function formatSmartUsdE7(priceE7: bigint, compactForRange = false): string {
  const abs = priceE7 < 0n ? -priceE7 : priceE7;
  if (abs === 0n) return "$0.00";
  if (abs < 100_000n) return formatUsdE7(priceE7, 6); // < $0.01 (e.g. ARS)
  if (abs < 10_000_000n) return formatUsdE7(priceE7, 4); // < $1.00 (e.g. XLM, XRP, ADA)
  if (abs < 1_000_000_000n) return formatUsdE7(priceE7, 2); // < $100 (e.g. SOL, EUR, LINK)
  return formatUsdE7(priceE7, compactForRange ? 0 : 2); // >= $100 (BTC, ETH, XAU)
}

export function formatSmartUsdNumber(val: number, compact = false): string {
  if (!Number.isFinite(val)) return "—";
  if (val === 0) return "$0.00";
  const neg = val < 0;
  const abs = Math.abs(val);
  const digits = abs < 0.01 ? 6 : abs < 1 ? 4 : abs < 100 ? 2 : compact ? 0 : 2;
  const formatted = abs.toLocaleString(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return `${neg ? "-" : ""}$${formatted}`;
}

export function xlmToStroops(xlm: number): bigint {
  if (!Number.isFinite(xlm) || xlm <= 0) return 0n;
  const fixed = xlm.toFixed(7);
  const [wholeStr = "0", fracStr = ""] = fixed.split(".");
  return BigInt(wholeStr) * 10_000_000n + BigInt(fracStr.padEnd(7, "0").slice(0, 7));
}

export function middleTruncate(value: string, head = 6, tail = 5): string {
  if (value.length <= head + tail + 1) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

export function formatCountdown(remainingSec: number): string {
  if (remainingSec <= 0) return "Expired";
  const d = Math.floor(remainingSec / 86400);
  const h = Math.floor((remainingSec % 86400) / 3600);
  const m = Math.floor((remainingSec % 3600) / 60);
  const s = remainingSec % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function formatRelativeAge(tsSec: number, nowSec: number): string {
  const diff = Math.max(0, nowSec - tsSec);
  if (diff < 60) return `${diff}s ago`;
  const mins = Math.floor(diff / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export function buildRangeLabels(thresholdsE7: bigint[], outcomeCount: number): string[] {
  if (outcomeCount === 2 && thresholdsE7.length === 1) {
    const k = formatSmartUsdE7(thresholdsE7[0], true);
    return [`Above ${k}`, `Below ${k}`];
  }
  if (thresholdsE7.length === outcomeCount - 1 && thresholdsE7.length > 0) {
    // Check if compact integer labels collide (e.g., tight ranges on $142.20 / $142.80)
    const compactFormatted = thresholdsE7.map((t) => formatSmartUsdE7(t, true));
    const hasCollision = new Set(compactFormatted).size < compactFormatted.length;
    const fmt = hasCollision ? thresholdsE7.map((t) => formatSmartUsdE7(t, false)) : compactFormatted;

    const labels: string[] = [];
    for (let i = 0; i < outcomeCount; i++) {
      if (i === 0) {
        labels.push(`< ${fmt[0]}`);
      } else if (i === outcomeCount - 1) {
        labels.push(`≥ ${fmt[i - 1]}`);
      } else {
        labels.push(`${fmt[i - 1]} – ${fmt[i]}`);
      }
    }
    return labels;
  }
  if (outcomeCount === 2) return ["YES", "NO"];
  return Array.from({ length: outcomeCount }, (_, i) => `Outcome #${i + 1}`);
}
