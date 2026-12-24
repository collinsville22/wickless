import { useCallback, useEffect, useState } from "react";
import {
  LeverageBucket,
  OracleQuote,
  PoolConfig,
  PoolState,
  PqVaultLock,
  PredictionMarket,
  readAccountXlmBalance,
  readContract,
  readReflectorLastPrice,
  readUserPredictionPositions,
  scAddr,
  scSym,
  scU32,
  scU64,
  UserPredictionPosition,
} from "../lib/stellar";

export interface WicklessLiveData {
  poolState: PoolState | null;
  poolConfig: PoolConfig | null;
  conserved: boolean | null;
  quotes: Record<string, OracleQuote>;
  buckets: LeverageBucket[];
  predictions: PredictionMarket[];
  userBucketShares: Record<number, bigint>;
  userPredictionPositions: Record<number, UserPredictionPosition>;
  userLpShares: bigint;
  userXlmBalance: bigint | null;
  pqLock: PqVaultLock | null;
  lastSyncedAt: number | null;
}

export type LoadStatus = "loading" | "ready" | "error";

const EMPTY_DATA: WicklessLiveData = {
  poolState: null,
  poolConfig: null,
  conserved: null,
  quotes: {},
  buckets: [],
  predictions: [],
  userBucketShares: {},
  userPredictionPositions: {},
  userLpShares: 0n,
  userXlmBalance: null,
  pqLock: null,
  lastSyncedAt: null,
};

const CORE_QUOTE_ASSETS = ["BTC", "ETH", "SOL", "XLM", "XAU", "EUR"];

export function useWicklessData(
  contractId: string,
  walletPub: string | undefined,
  muxIdBigInt: bigint,
  isBusy: boolean
) {
  const [status, setStatus] = useState<LoadStatus>("loading");
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<WicklessLiveData>(EMPTY_DATA);
  const [muxLpTotal, setMuxLpTotal] = useState<bigint>(0n);
  const [nowSec, setNowSec] = useState<number>(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowSec(Math.floor(Date.now() / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  // Decoupled debounced mux sub-account lookup so editing Mux ID never triggers a full app RPC reload
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void readContract<bigint>(contractId, "get_mux_lp_total", [scU64(muxIdBigInt)], walletPub)
        .then((val) => setMuxLpTotal(val))
        .catch(() => setMuxLpTotal(0n));
    }, 220);
    return () => window.clearTimeout(timer);
  }, [contractId, muxIdBigInt, walletPub, data.lastSyncedAt]);

  const refresh = useCallback(
    async (overridePub?: string) => {
      const pub = overridePub ?? walletPub;
      setRefreshing(true);
      try {
        const [st, cfg, cons, ...coreQuotes] = await Promise.all([
          readContract<PoolState>(contractId, "get_state", [], pub),
          readContract<PoolConfig>(contractId, "get_config", [], pub).catch(() => null),
          readContract<boolean>(contractId, "check_conservation", [], pub).catch(() => null),
          ...CORE_QUOTE_ASSETS.map((sym) =>
            readContract<OracleQuote>(contractId, "get_live_quote", [scSym(sym)], pub).catch(() => null)
          ),
        ]);

        const quotes: Record<string, OracleQuote> = {};
        CORE_QUOTE_ASSETS.forEach((sym, i) => {
          const q = coreQuotes[i];
          if (q) quotes[sym] = q;
        });

        const bucketCount = Number(st.next_bucket_id);
        const predCount = Number(st.next_prediction_id);

        const [rawBuckets, rawPreds] = await Promise.all([
          Promise.all(
            Array.from({ length: bucketCount }, (_, i) =>
              readContract<LeverageBucket>(contractId, "get_bucket", [scU32(i)], pub).catch(() => null)
            )
          ),
          Promise.all(
            Array.from({ length: predCount }, (_, i) =>
              readContract<PredictionMarket>(contractId, "get_prediction", [scU32(i)], pub).catch(() => null)
            )
          ),
        ]);

        const buckets = rawBuckets.filter((b): b is LeverageBucket => b !== null);
        const predictions = rawPreds.filter((p): p is PredictionMarket => p !== null);

        // Fetch live quotes for any additional permissionlessly launched assets (SOL, AVAX, GBP, etc.)
        const extraAssets = new Set<string>();
        for (const b of buckets) {
          if (b.asset && !quotes[b.asset]) extraAssets.add(b.asset);
        }
        for (const p of predictions) {
          if (p.asset && p.asset !== "EVENT" && !quotes[p.asset]) extraAssets.add(p.asset);
        }
        if (extraAssets.size > 0) {
          const extraList = Array.from(extraAssets);
          const extraResults = await Promise.all(
            extraList.map((sym) =>
              readContract<OracleQuote>(contractId, "get_live_quote", [scSym(sym)], pub).catch(() =>
                readReflectorLastPrice(sym, cfg)
              )
            )
          );
          extraList.forEach((sym, i) => {
            const q = extraResults[i];
            if (q) quotes[sym] = q;
          });
        }

        let userLpShares = 0n;
        let userXlmBalance: bigint | null = null;
        let pqLock: PqVaultLock | null = null;
        const userBucketShares: Record<number, bigint> = {};
        let userPredictionPositions: Record<number, UserPredictionPosition> = {};

        if (pub) {
          const [lpSh, xlmBal, pq, predPos, ...bShares] = await Promise.all([
            readContract<bigint>(contractId, "get_lp_shares", [scAddr(pub)], pub).catch(() => 0n),
            readAccountXlmBalance(pub),
            readContract<PqVaultLock | null>(contractId, "get_pq_vault", [scAddr(pub)], pub).catch(() => null),
            readUserPredictionPositions(contractId, pub, predictions),
            ...buckets.map((b) =>
              readContract<bigint>(contractId, "get_bucket_shares", [scU32(Number(b.id)), scAddr(pub)], pub).catch(
                () => 0n
              )
            ),
          ]);
          userLpShares = lpSh;
          userXlmBalance = xlmBal;
          pqLock = pq;
          userPredictionPositions = predPos;
          buckets.forEach((b, idx) => {
            userBucketShares[Number(b.id)] = bShares[idx] ?? 0n;
          });
        }

        setData((prev) => ({
          poolState: st,
          poolConfig: cfg,
          conserved: cons,
          quotes: { ...prev.quotes, ...quotes },
          buckets,
          predictions,
          userBucketShares,
          userPredictionPositions,
          userLpShares,
          userXlmBalance,
          pqLock,
          lastSyncedAt: Date.now(),
        }));
        setError(null);
        setStatus("ready");
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        setStatus((prev) => (prev === "ready" ? "ready" : "error"));
      } finally {
        setRefreshing(false);
      }
    },
    [contractId, walletPub]
  );

  // Merge lazy-fetched catalog quotes into shared state
  const mergeQuotes = useCallback((incoming: Record<string, OracleQuote>) => {
    setData((prev) => ({
      ...prev,
      quotes: { ...prev.quotes, ...incoming },
    }));
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Gentle 30-second background poll (paused when tab is hidden or transaction is in flight)
  useEffect(() => {
    const id = window.setInterval(() => {
      if (!document.hidden && !isBusy) {
        void refresh();
      }
    }, 30_000);
    return () => window.clearInterval(id);
  }, [refresh, isBusy]);

  return { status, refreshing, error, data, muxLpTotal, nowSec, refresh, mergeQuotes };
}
