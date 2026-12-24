// Pinned Stellar Testnet (Protocol 30) deployment constants — kept in sync with deployments/testnet.json
// and verified automatically by scripts/verify-testnet.mjs in CI.
export const CONTRACT_ID =
  import.meta.env.VITE_CONTRACT_ID || "CDEBOLSRCL4HO3XHKBTYOW7X3HF6CFGU46VHGMYXM76SIQNBY6BJNDSM";

export const NATIVE_TOKEN_ID =
  import.meta.env.VITE_NATIVE_TOKEN_ID || "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
