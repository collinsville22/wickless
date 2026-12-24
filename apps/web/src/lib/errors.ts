export interface TranslatedError {
  code: number | null;
  headline: string;
  recovery: string;
  raw: string;
}

const CONTRACT_ERROR_MAP: Record<number, { headline: string; recovery: string }> = {
  1: { headline: "Pool already initialized.", recovery: "Refresh live state to continue." },
  2: { headline: "Pool contract is not initialized.", recovery: "Verify the pinned Testnet contract ID." },
  3: { headline: "Protocol trading is temporarily paused.", recovery: "Inspect live guardrails in the PQ Vault tab." },
  4: { headline: "Amount must be greater than zero.", recovery: "Enter a positive XLM amount within your balance." },
  5: { headline: "Unsupported leverage multiplier.", recovery: "Choose -3x, -2x, +2x, or +3x leverage." },
  6: { headline: "Token symbol already exists.", recovery: "Choose a unique ticker symbol (e.g., AVAX3L)." },
  7: { headline: "Selected leveraged token was not found.", recovery: "Sync live state and pick an active token." },
  8: { headline: "Blocked by 80% Exposure Safety Cap.", recovery: "Lower order size or deposit LP liquidity in the Earn tab." },
  9: { headline: "Insufficient idle pool liquidity.", recovery: "Withdraw within the 20% idle liquidity buffer." },
  10: { headline: "Not enough shares for this order.", recovery: "Reduce amount to your available share balance." },
  11: { headline: "Oracle price is stale.", recovery: "Wait for Reflector/RedStone heartbeat, then retry." },
  12: { headline: "Oracle divergence circuit-breaker active.", recovery: "Live feeds diverged beyond max spread; retry shortly." },
  13: { headline: "Live oracle feed unavailable for this asset.", recovery: "Check live oracle status or pick BTC/ETH/XLM/SOL/XAU/EUR." },
  14: { headline: "5-minute Anomaly Circuit-Breaker active.", recovery: "Pool loss exceeded 8% in 10m; resumes automatically." },
  15: { headline: "Blocked by Post-Quantum Vault Lock.", recovery: "Unlock with your ML-DSA-65 signature in the PQ Vault tab." },
  16: { headline: "Invalid ML-DSA-65 signature.", recovery: "Ensure your browser PQ key matches the locked on-chain PQ Vault key." },
  17: { headline: "Prediction market not found.", recovery: "Sync live state to refresh active markets." },
  18: { headline: "Invalid outcome configuration.", recovery: "Select between 2 and 8 valid outcomes." },
  19: { headline: "Betting closed — market has expired or cancelled.", recovery: "Trigger settlement or emergency refund if eligible." },
  20: { headline: "Market has not expired yet.", recovery: "Wait for the countdown timer before settling." },
  21: { headline: "Market is already resolved or disputed.", recovery: "Claim payout if resolved, or inspect dispute status." },
  22: { headline: "Market is not resolved yet.", recovery: "Wait for settlement before claiming." },
  23: { headline: "No winning stake to claim for this wallet.", recovery: "Confirm you are using the wallet that placed the winning bet." },
  24: { headline: "An outcome proposal is already active.", recovery: "Challenge it within the window or finalize after." },
  25: { headline: "No active outcome proposal.", recovery: "Submit a bonded outcome proposal first." },
  26: { headline: "Challenge window is still open.", recovery: "Wait for the countdown to reach 00:00 before finalizing." },
  27: { headline: "Challenge window has already closed.", recovery: "Finalize the unchallenged outcome now." },
  28: { headline: "Market is not currently disputed.", recovery: "Only challenged markets use PQ referee backstop." },
  29: { headline: "24h emergency refund not unlocked yet.", recovery: "Refunds unlock 24h after expiry (or 24h after an unresolved dispute)." },
  30: { headline: "Duplicate PQ referee signature.", recovery: "Dispute resolution requires two distinct referees." },
  31: { headline: "Invalid CAP-0084 muxed account target.", recovery: "Enter a valid non-negative integer Mux ID." },
  32: { headline: "Signer not authorized for this action.", recovery: "Switch to the authorized account (proposers cannot self-challenge)." },
};

export function translateSorobanError(err: unknown): TranslatedError {
  const raw = err instanceof Error ? err.message : String(err);
  const match = raw.match(/Error\(Contract,\s*#(\d+)\)/i);
  if (match) {
    const code = Number(match[1]);
    const known = CONTRACT_ERROR_MAP[code];
    if (known) {
      return { code, headline: `${known.headline} (#${code})`, recovery: known.recovery, raw };
    }
  }
  if (/Error\(Crypto,|ml_dsa_65_verify/i.test(raw)) {
    return {
      code: 16,
      headline: "Invalid ML-DSA-65 signature. (#16)",
      recovery: CONTRACT_ERROR_MAP[16].recovery,
      raw,
    };
  }
  if (/insufficient balance|not within the allowed range/i.test(raw)) {
    return {
      code: null,
      headline: "Insufficient Testnet XLM balance.",
      recovery: "Lower the order size or reset your Demo Wallet for a fresh 10k XLM Friendbot balance.",
      raw,
    };
  }
  if (/account not found|404/i.test(raw)) {
    return {
      code: null,
      headline: "Testnet account is not funded yet.",
      recovery: "Fund this Stellar Testnet account via Friendbot, or click Try Demo (10k XLM).",
      raw,
    };
  }
  if (/freighter is set to/i.test(raw)) {
    return {
      code: null,
      headline: "Freighter is on the wrong network.",
      recovery: "Switch Freighter to Stellar Testnet, or click Try Demo (10k XLM).",
      raw,
    };
  }
  if (/freighter.*(declined|rejected|cancel)|user declined/i.test(raw)) {
    return {
      code: null,
      headline: "Transaction signature rejected in Freighter.",
      recovery: "Approve the signing prompt in Freighter to submit the transaction.",
      raw,
    };
  }
  if (/freighter/i.test(raw)) {
    return {
      code: null,
      headline: "Freighter wallet unavailable.",
      recovery: "Install Freighter or click Try Demo (10k XLM) for instant Testnet testing.",
      raw,
    };
  }
  if (/TRY_AGAIN_LATER|txBadSeq/i.test(raw)) {
    return {
      code: null,
      headline: "Stellar Testnet RPC busy or sequence mismatch.",
      recovery: "Wait a moment and retry your transaction.",
      raw,
    };
  }
  if (/timed out waiting for tx/i.test(raw)) {
    return {
      code: null,
      headline: "Confirmation timed out.",
      recovery: "Sync live state to verify if the transaction landed on-chain.",
      raw,
    };
  }
  return {
    code: null,
    headline: "Transaction could not complete.",
    recovery: "Inspect the diagnostic below or sync live state and try again.",
    raw,
  };
}
