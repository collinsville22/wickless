export function parsePositiveDecimal(raw: string): { ok: true; value: number } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, error: "Enter an amount." };
  if (!/^\d+(\.\d{0,7})?$/.test(trimmed)) {
    return { ok: false, error: "Enter a valid positive number (max 7 decimals)." };
  }
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value <= 0) {
    return { ok: false, error: "Amount must be greater than zero." };
  }
  return { ok: true, value };
}

export function parseMuxId(raw: string): { ok: true; value: bigint } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false, error: "Mux ID must be a non-negative integer." };
  }
  try {
    const value = BigInt(trimmed);
    if (value < 0n || value > 18_446_744_073_709_551_615n) {
      return { ok: false, error: "Mux ID exceeds 64-bit unsigned limit." };
    }
    return { ok: true, value };
  } catch {
    return { ok: false, error: "Invalid integer." };
  }
}

export function validateTokenSymbol(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const clean = raw.trim().toUpperCase();
  if (!/^[A-Z0-9_]{2,12}$/.test(clean)) {
    return { ok: false, error: "Use 2–12 uppercase letters/numbers (e.g., ETH3L)." };
  }
  return { ok: true, value: clean };
}

export function validateEventTitle(raw: string): { ok: true; value: string } | { ok: false; error: string } {
  const clean = raw.trim();
  if (clean.length < 6 || clean.length > 96) {
    return { ok: false, error: "Enter a clear question (6–96 characters)." };
  }
  return { ok: true, value: clean };
}
