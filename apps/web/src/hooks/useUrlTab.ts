import { useCallback, useEffect, useState } from "react";

export type WorkspaceTab = "trade" | "predict" | "earn" | "vault";

const VALID_TABS: readonly WorkspaceTab[] = ["trade", "predict", "earn", "vault"];

function readUrlState(): { tab: WorkspaceTab; marketId: number | null } {
  if (typeof window === "undefined") return { tab: "trade", marketId: null };
  const params = new URLSearchParams(window.location.search);
  const rawTab = params.get("tab");
  const rawMarket = params.get("market");
  const parsedMarket = rawMarket !== null && /^\d+$/.test(rawMarket) ? Number(rawMarket) : null;
  const tab: WorkspaceTab =
    rawTab && (VALID_TABS as readonly string[]).includes(rawTab)
      ? (rawTab as WorkspaceTab)
      : parsedMarket !== null
      ? "predict"
      : "trade";
  return { tab, marketId: tab === "predict" ? parsedMarket : null };
}

export function useUrlTab(): {
  tab: WorkspaceTab;
  marketId: number | null;
  setTab: (next: WorkspaceTab) => void;
  setMarketId: (next: number | null) => void;
} {
  const [state, setState] = useState(readUrlState);

  const syncUrl = useCallback((nextTab: WorkspaceTab, nextMarket: number | null) => {
    const normalizedMarket = nextTab === "predict" ? nextMarket : null;
    setState((prev) => {
      if (prev.tab === nextTab && prev.marketId === normalizedMarket) return prev;
      if (typeof window !== "undefined") {
        const url = new URL(window.location.href);
        url.searchParams.set("tab", nextTab);
        if (nextTab === "predict" && normalizedMarket !== null) {
          url.searchParams.set("market", String(normalizedMarket));
        } else {
          url.searchParams.delete("market");
        }
        window.history.pushState({}, "", url.toString());
      }
      return { tab: nextTab, marketId: normalizedMarket };
    });
  }, []);

  const setTab = useCallback(
    (next: WorkspaceTab) => {
      syncUrl(next, next === "predict" ? state.marketId : null);
    },
    [syncUrl, state.marketId]
  );

  const setMarketId = useCallback(
    (next: number | null) => {
      syncUrl("predict", next);
    },
    [syncUrl]
  );

  useEffect(() => {
    const onPop = () => setState(readUrlState());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  return { tab: state.tab, marketId: state.marketId, setTab, setMarketId };
}
