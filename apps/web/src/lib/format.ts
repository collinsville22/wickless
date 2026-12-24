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

export function buildRangeLabels(thresholdsE7: bigint[], outcomeCount: number): string[] {
  if (outcomeCount === 2 && thresholdsE7.length === 1) {
    const k = formatUsdE7(thresholdsE7[0], 0);
    return [`Above ${k}`, `Below ${k}`];
  }
  if (thresholdsE7.length === outcomeCount - 1 && thresholdsE7.length > 0) {
    const labels: string[] = [];
    for (let i = 0; i < outcomeCount; i++) {
      if (i === 0) {
        labels.push(`< ${formatUsdE7(thresholdsE7[0], 0)}`);
      } else if (i === outcomeCount - 1) {
        labels.push(`≥ ${formatUsdE7(thresholdsE7[i - 1], 0)}`);
      } else {
        labels.push(`${formatUsdE7(thresholdsE7[i - 1], 0)} – ${formatUsdE7(thresholdsE7[i], 0)}`);
      }
    }
    return labels;
  }
  if (outcomeCount === 2) return ["YES", "NO"];
  return Array.from({ length: outcomeCount }, (_, i) => `Outcome #${i + 1}`);
}
