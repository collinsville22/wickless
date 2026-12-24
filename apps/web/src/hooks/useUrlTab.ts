import { useCallback, useEffect, useState } from "react";

export type WorkspaceTab = "trade" | "predict" | "earn" | "vault";

const VALID_TABS: readonly WorkspaceTab[] = ["trade", "predict", "earn", "vault"];

function readTabFromUrl(): WorkspaceTab {
  if (typeof window === "undefined") return "trade";
  const param = new URLSearchParams(window.location.search).get("tab");
  if (param && (VALID_TABS as readonly string[]).includes(param)) {
    return param as WorkspaceTab;
  }
  return "trade";
}

export function useUrlTab(): [WorkspaceTab, (next: WorkspaceTab) => void] {
  const [tab, setTabState] = useState<WorkspaceTab>(readTabFromUrl);

  const setTab = useCallback((next: WorkspaceTab) => {
    setTabState(next);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("tab", next);
      window.history.replaceState({}, "", url.toString());
    }
  }, []);

  useEffect(() => {
    const onPop = () => setTabState(readTabFromUrl());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  return [tab, setTab];
}
