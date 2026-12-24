import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, Plus, Search, X } from "lucide-react";
import {
  AssetCategory,
  CatalogAsset,
  deriveCanonicalTokenSymbol,
  ORACLE_CATALOG,
} from "../../lib/assets";
import { formatSmartUsdE7 } from "../../lib/format";
import {
  LeverageBucket,
  OracleQuote,
  PoolConfig,
  readReflectorLastPrice,
} from "../../lib/stellar";
import { AssetBadge } from "./AssetBadge";
import { SlidingSegmented } from "../ui/SlidingSegmented";
import { SlidingTabs } from "../ui/SlidingTabs";

type FilterTab = "all" | "live" | AssetCategory;

interface AssetLibraryModalProps {
  open: boolean;
  buckets: LeverageBucket[];
  quotes: Record<string, OracleQuote>;
  poolConfig: PoolConfig | null;
  busy: string | null;
  onClose: () => void;
  onMergeQuotes: (incoming: Record<string, OracleQuote>) => void;
  onSelectBucket: (bucketId: number) => void;
  onLaunchToken: (symbol: string, asset: string, leverage: number) => Promise<number | null>;
}

const LEVERAGE_OPTIONS = [
  { value: 3, label: "+3x", tone: "long" as const },
  { value: 2, label: "+2x", tone: "long" as const },
  { value: -2, label: "-2x", tone: "short" as const },
  { value: -3, label: "-3x", tone: "short" as const },
];

export const AssetLibraryModal: React.FC<AssetLibraryModalProps> = ({
  open,
  buckets,
  quotes,
  poolConfig,
  busy,
  onClose,
  onMergeQuotes,
  onSelectBucket,
  onLaunchToken,
}) => {
  const [query, setQuery] = useState<string>("");
  const [category, setCategory] = useState<FilterTab>("all");
  const [leverage, setLeverage] = useState<number>(3);
  const [activeIdx, setActiveIdx] = useState<number>(0);
  const [launchingSymbol, setLaunchingSymbol] = useState<string | null>(null);
  const [fetchingCatalog, setFetchingCatalog] = useState<boolean>(false);
  const [scrollMask, setScrollMask] = useState({ up: false, down: false });
  const modalRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const fetchedRef = useRef<boolean>(false);

  useEffect(() => {
    if (!open) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const t = window.setTimeout(() => searchRef.current?.focus(), 30);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.clearTimeout(t);
      prevFocus?.focus();
    };
  }, [open]);

  const quotesRef = useRef(quotes);
  quotesRef.current = quotes;

  // Lazy-fetch missing Reflector SEP-40 live prices in batches of 5 when library opens
  useEffect(() => {
    if (!open || fetchedRef.current) return;
    const missing = ORACLE_CATALOG.map((a) => a.symbol).filter((sym) => !quotesRef.current[sym]);
    if (missing.length === 0) {
      fetchedRef.current = true;
      return;
    }
    let cancelled = false;
    setFetchingCatalog(true);
    (async () => {
      let resolvedCount = 0;
      try {
        for (let i = 0; i < missing.length; i += 5) {
          if (cancelled) return;
          const chunk = missing.slice(i, i + 5);
          const results = await Promise.all(
            chunk.map((sym) => readReflectorLastPrice(sym, poolConfig))
          );
          const batch: Record<string, OracleQuote> = {};
          chunk.forEach((sym, idx) => {
            const q = results[idx];
            if (q) {
              batch[sym] = q;
              resolvedCount += 1;
            }
          });
          if (!cancelled && Object.keys(batch).length > 0) {
            onMergeQuotes(batch);
          }
        }
        if (!cancelled && resolvedCount === missing.length) {
          fetchedRef.current = true;
        }
      } finally {
        if (!cancelled) setFetchingCatalog(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, poolConfig, onMergeQuotes]);

  const bucketByAssetLev = useMemo(() => {
    const map = new Map<string, LeverageBucket>();
    for (const b of buckets) {
      map.set(`${b.asset.toUpperCase()}:${Number(b.target_lev)}`, b);
    }
    return map;
  }, [buckets]);

  const liveAssetsSet = useMemo(
    () => new Set(buckets.map((b) => b.asset.toUpperCase())),
    [buckets]
  );

  const categoryTabs = useMemo(
    () => [
      { id: "all" as const, label: `All (${ORACLE_CATALOG.length})` },
      { id: "live" as const, label: `Live (${liveAssetsSet.size})` },
      { id: "majors" as const, label: "Majors" },
      { id: "altcoins" as const, label: "Altcoins" },
      { id: "fx" as const, label: "FX & Gold" },
    ],
    [liveAssetsSet.size]
  );

  const filteredAssets = useMemo<CatalogAsset[]>(() => {
    const q = query.trim().toLowerCase();
    return ORACLE_CATALOG.filter((item) => {
      if (category === "live" && !liveAssetsSet.has(item.symbol)) return false;
      if (category !== "all" && category !== "live" && item.category !== category) return false;
      if (!q) return true;
      const derived = deriveCanonicalTokenSymbol(item.symbol, leverage).toLowerCase();
      return (
        item.symbol.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q) ||
        derived.includes(q)
      );
    });
  }, [query, category, liveAssetsSet, leverage]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query, category, leverage]);

  const updateScrollMask = () => {
    const el = listRef.current;
    if (!el) return;
    setScrollMask({
      up: el.scrollTop > 4,
      down: el.scrollTop + el.clientHeight < el.scrollHeight - 4,
    });
  };

  useEffect(() => {
    if (open) updateScrollMask();
  }, [open, filteredAssets.length]);

  const executeRow = async (item: CatalogAsset) => {
    const existing = bucketByAssetLev.get(`${item.symbol}:${leverage}`);
    if (existing) {
      onSelectBucket(Number(existing.id));
      onClose();
      return;
    }
    if (busy || poolConfig?.paused) return;
    const sym = deriveCanonicalTokenSymbol(item.symbol, leverage);
    setLaunchingSymbol(item.symbol);
    try {
      const createdId = await onLaunchToken(sym, item.symbol, leverage);
      if (typeof createdId === "number" && Number.isFinite(createdId)) {
        onSelectBucket(createdId);
        onClose();
      }
    } finally {
      setLaunchingSymbol(null);
    }
  };
  const executeRowRef = useRef(executeRow);
  executeRowRef.current = executeRow;

  useEffect(() => {
    if (!open) return;
    const activeEl = listRef.current?.querySelector<HTMLElement>('[data-active="true"]');
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [open, activeIdx]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "Tab" && modalRef.current) {
        const focusables = modalRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]):not([tabindex="-1"]), [href], input:not([disabled]):not([tabindex="-1"]), [tabindex]:not([tabindex="-1"])'
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (!modalRef.current.contains(document.activeElement)) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        } else if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        if (filteredAssets.length === 0) return;
        setActiveIdx((i) => Math.min(filteredAssets.length - 1, i + 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (filteredAssets.length === 0) return;
        setActiveIdx((i) => Math.max(0, i - 1));
      } else if (e.key === "Enter" && filteredAssets[activeIdx]) {
        const active = document.activeElement;
        const onSearch = active === searchRef.current || active === document.body;
        if (!onSearch) return;
        e.preventDefault();
        void executeRowRef.current(filteredAssets[activeIdx]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, filteredAssets, activeIdx, onClose]);

  if (!open) return null;

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Oracle-Verified Token Library"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div ref={modalRef} className="library-modal tray-enter">
        <div className="library-head">
          <div className="row-between">
            <div>
              <strong style={{ fontSize: "15px", fontWeight: 560 }}>Markets</strong>
              <span style={{ fontSize: "12px", color: "var(--ink-muted)", marginLeft: "8px" }}>
                20 live assets
              </span>
            </div>
            <button
              type="button"
              className="btn btn-icon btn-ghost interactive"
              aria-label="Close token library"
              onClick={onClose}
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>

          <div className="library-search-row">
            <Search size={14} style={{ color: "var(--icon)", flexShrink: 0 }} aria-hidden="true" />
            <input
              ref={searchRef}
              type="text"
              className="library-search-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search BTC, SOL, XAU Gold, XRP, EUR, GBP…"
              aria-label="Filter oracle-verified assets"
            />
            <span className="kbd">Esc</span>
          </div>

          <div className="library-controls">
            <SlidingTabs
              items={categoryTabs}
              value={category}
              onChange={setCategory}
              ariaLabel="Asset categories"
              variant="underline"
            />
            <SlidingSegmented
              options={LEVERAGE_OPTIONS}
              value={leverage}
              onChange={setLeverage}
              ariaLabel="Target leverage multiplier"
              size="sm"
            />
          </div>
        </div>

        <div
          ref={listRef}
          onScroll={updateScrollMask}
          data-can-scroll-up={scrollMask.up ? "true" : undefined}
          data-can-scroll-down={scrollMask.down ? "true" : undefined}
          className="library-list scroll-masked"
          role="list"
          aria-label="Available oracle assets"
        >
          {filteredAssets.map((item, idx) => {
            const q = quotes[item.symbol];
            const derivedSym = deriveCanonicalTokenSymbol(item.symbol, leverage);
            const existing = bucketByAssetLev.get(`${item.symbol}:${leverage}`);
            const isActive = idx === activeIdx;

            return (
              <div
                key={item.symbol}
                role="listitem"
                data-active={isActive ? "true" : undefined}
                className={`library-row ${isActive ? "active-row" : ""}`}
                onMouseEnter={() => setActiveIdx(idx)}
              >
                <div className="library-asset-col">
                  <AssetBadge symbol={item.symbol} size={28} />
                  <div style={{ minWidth: 0 }}>
                    <div className="library-asset-name">
                      <span>{item.symbol}</span>
                      <span style={{ fontWeight: 450, color: "var(--ink-secondary)" }}>{item.name}</span>
                    </div>
                    <div className="library-asset-sub">
                      {item.hasRedstone
                        ? "Crypto · Dual Feed"
                        : item.source === "fx"
                        ? "FX & Gold"
                        : "Crypto"}
                    </div>
                  </div>
                </div>

                <div className="library-price-col mono">
                  <div className="library-price-main">
                    {q ? (
                      formatSmartUsdE7(q.median_price_e7)
                    ) : fetchingCatalog ? (
                      <span className="skeleton" style={{ width: "60px", height: "14px" }} />
                    ) : (
                      "—"
                    )}
                  </div>
                  <div className="library-price-sub">
                    {q
                      ? q.spread_bps === 0n
                        ? "Live"
                        : `${(Number(q.spread_bps) / 100).toFixed(2)}% spread`
                      : "Live"}
                  </div>
                </div>

                <div>
                  {existing ? (
                    <button
                      type="button"
                      className="btn btn-sm btn-primary interactive"
                      onFocus={() => setActiveIdx(idx)}
                      onClick={() => void executeRow(item)}
                    >
                      <span>Trade {existing.name}</span>
                      <ArrowRight size={12} aria-hidden="true" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-sm interactive"
                      data-leading="true"
                      disabled={Boolean(busy) || Boolean(poolConfig?.paused)}
                      onFocus={() => setActiveIdx(idx)}
                      onClick={() => void executeRow(item)}
                    >
                      <Plus size={12} aria-hidden="true" />
                      <span>
                        {busy === "Launch Token" && launchingSymbol === item.symbol
                          ? "Creating…"
                          : `Create ${derivedSym}`}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}

          {filteredAssets.length === 0 && (
            <div style={{ padding: "24px", textAlign: "center", color: "var(--ink-muted)", fontSize: "13px" }}>
              No live Stellar oracle feeds match &ldquo;{query}&rdquo;.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
