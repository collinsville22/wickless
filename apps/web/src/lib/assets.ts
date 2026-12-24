export type AssetCategory = "majors" | "altcoins" | "fx";
export type OracleSourceKind = "cex" | "fx";

export interface CatalogAsset {
  symbol: string;
  name: string;
  category: AssetCategory;
  source: OracleSourceKind;
  hasRedstone?: boolean;
  isCoinMargined?: boolean;
  subtitle?: string;
}

// Verified live Stellar Testnet feeds on Reflector CEX, RedStone, and Reflector FX.
// Excludes MATIC & DAI which currently return null on Testnet.
export const ORACLE_CATALOG: readonly CatalogAsset[] = [
  // Majors (4)
  { symbol: "BTC", name: "Bitcoin", category: "majors", source: "cex", hasRedstone: true },
  { symbol: "ETH", name: "Ethereum", category: "majors", source: "cex", hasRedstone: true },
  { symbol: "SOL", name: "Solana", category: "majors", source: "cex" },
  { symbol: "XLM", name: "Stellar Lumens", category: "majors", source: "cex", isCoinMargined: true, subtitle: "Coin-Margined" },

  // Altcoins (7)
  { symbol: "XRP", name: "XRP", category: "altcoins", source: "cex" },
  { symbol: "AVAX", name: "Avalanche", category: "altcoins", source: "cex" },
  { symbol: "LINK", name: "Chainlink", category: "altcoins", source: "cex" },
  { symbol: "UNI", name: "Uniswap", category: "altcoins", source: "cex" },
  { symbol: "ADA", name: "Cardano", category: "altcoins", source: "cex" },
  { symbol: "DOT", name: "Polkadot", category: "altcoins", source: "cex" },
  { symbol: "ATOM", name: "Cosmos", category: "altcoins", source: "cex" },

  // Gold & FX (9)
  { symbol: "XAU", name: "Gold Spot (oz)", category: "fx", source: "fx", subtitle: "Gold Spot" },
  { symbol: "EUR", name: "Euro", category: "fx", source: "fx" },
  { symbol: "GBP", name: "British Pound", category: "fx", source: "fx" },
  { symbol: "CHF", name: "Swiss Franc", category: "fx", source: "fx" },
  { symbol: "CAD", name: "Canadian Dollar", category: "fx", source: "fx" },
  { symbol: "BRL", name: "Brazilian Real", category: "fx", source: "fx" },
  { symbol: "MXN", name: "Mexican Peso", category: "fx", source: "fx" },
  { symbol: "THB", name: "Thai Baht", category: "fx", source: "fx" },
  { symbol: "ARS", name: "Argentine Peso", category: "fx", source: "fx" },
];

export const CATALOG_BY_SYMBOL: Record<string, CatalogAsset> = Object.fromEntries(
  ORACLE_CATALOG.map((a) => [a.symbol, a])
);

export function deriveCanonicalTokenSymbol(asset: string, leverage: number): string {
  const dir = leverage > 0 ? "L" : "S";
  return `${asset.toUpperCase()}${Math.abs(leverage)}${dir}`;
}

export function getAssetMeta(symbol: string): CatalogAsset {
  return (
    CATALOG_BY_SYMBOL[symbol.toUpperCase()] ?? {
      symbol: symbol.toUpperCase(),
      name: symbol.toUpperCase(),
      category: "altcoins",
      source: "cex",
    }
  );
}
