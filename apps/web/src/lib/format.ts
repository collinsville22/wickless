export function formatXlm(stroops: bigint, decimals = 2): string {
  const neg = stroops < 0n;
  const abs = neg ? -stroops : stroops;
  const whole = abs / 10_000_000n;
  if (decimals <= 0) {
    return `${neg ? "-" : ""}${whole.toLocaleString()}`;
  }
  const frac = (abs % 10_000_000n).toString().padStart(7, "0").slice(0, decimals);
  return `${neg ? "-" : ""}${whole.toLocaleString()}.${frac}`;
}

export function formatUsdE7(priceE7: bigint, decimals = 2): string {
  const neg = priceE7 < 0n;
  const abs = neg ? -priceE7 : priceE7;
  const whole = abs / 10_000_000n;
  if (decimals <= 0) {
    return `${neg ? "-" : ""}$${whole.toLocaleString()}`;
  }
  const frac = (abs % 10_000_000n).toString().padStart(7, "0").slice(0, decimals);
  return `${neg ? "-" : ""}$${whole.toLocaleString()}.${frac}`;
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
  const abs = Math.abs(val);
  const digits = abs < 0.01 ? 6 : abs < 1 ? 4 : abs < 100 ? 2 : compact ? 0 : 2;
  return `$${val.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function xlmToStroops(xlm: number): bigint {
  return BigInt(Math.round(xlm * 10_000_000));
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
    const labels: string[] = [];
    for (let i = 0; i < outcomeCount; i++) {
      if (i === 0) {
        labels.push(`< ${formatSmartUsdE7(thresholdsE7[0], true)}`);
      } else if (i === outcomeCount - 1) {
        labels.push(`≥ ${formatSmartUsdE7(thresholdsE7[i - 1], true)}`);
      } else {
        labels.push(
          `${formatSmartUsdE7(thresholdsE7[i - 1], true)} – ${formatSmartUsdE7(thresholdsE7[i], true)}`
        );
      }
    }
    return labels;
  }
  if (outcomeCount === 2) return ["YES", "NO"];
  return Array.from({ length: outcomeCount }, (_, i) => `Outcome #${i + 1}`);
}
