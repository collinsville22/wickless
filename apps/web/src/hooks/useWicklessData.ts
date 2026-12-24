import { useCallback, useEffect, useRef, useState } from "react";
import {
  LeverageBucket,
  OracleQuote,
  PoolConfig,
  PoolState,
  PqVaultLock,
  PredictionMarket,
  readAccountXlmBalance,
  readContract,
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

async function safeRead<T>(p: Promise<T>): Promise<{ ok: true; value: T } | { ok: false }> {
  try {
    return { ok: true, value: await p };
  } catch {
    return { ok: false };
  }
}

export function useWicklessData(
  contractId: string,
  walletPub: string | undefined,
  muxIdBigInt: bigint | null,
  isBusy: boolean
) {
  const [status, setStatus] = useState<LoadStatus>("loading");
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<WicklessLiveData>(EMPTY_DATA);
  const [muxLpTotal, setMuxLpTotal] = useState<bigint | null>(null);
  const [nowSec, setNowSec] = useState<number>(() => Math.floor(Date.now() / 1000));

  const reqIdRef = useRef(0);
  const walletPubRef = useRef<string | undefined>(walletPub);
  walletPubRef.current = walletPub;
  const prevWalletPubRef = useRef<string | undefined>(walletPub);
  const prevMuxKeyRef = useRef<string>("");

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowSec(Math.floor(Date.now() / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  // Immediately clear user-scoped positions when wallet switches or disconnects
  useEffect(() => {
    if (prevWalletPubRef.current !== walletPub) {
      prevWalletPubRef.current = walletPub;
      setData((prev) => ({
        ...prev,
        userBucketShares: {},
        userPredictionPositions: {},
        userLpShares: 0n,
        userXlmBalance: null,
        pqLock: null,
      }));
    }
  }, [walletPub]);

  // Decoupled debounced mux sub-account lookup with cancellation guard
  useEffect(() => {
    const muxKey = muxIdBigInt === null ? "" : `${contractId}:${muxIdBigInt.toString()}`;
    const keyChanged = prevMuxKeyRef.current !== muxKey;
    prevMuxKeyRef.current = muxKey;

    if (muxIdBigInt === null) {
      setMuxLpTotal(null);
      return;
    }
    if (keyChanged) {
      setMuxLpTotal(null);
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      void readContract<bigint>(contractId, "get_mux_lp_total", [scU64(muxIdBigInt)], walletPub)
        .then((val) => {
          if (!cancelled) setMuxLpTotal(val);
        })
        .catch(() => {
          if (!cancelled && keyChanged) setMuxLpTotal(null);
        });
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [contractId, muxIdBigInt, walletPub, data.lastSyncedAt]);

  const refresh = useCallback(
    async (overridePub?: string) => {
      const pub = overridePub ?? walletPub;
      const reqId = ++reqIdRef.current;
      setRefreshing(true);
      try {
        const [st, cfgRes, consRes, ...coreQuotes] = await Promise.all([
          readContract<PoolState>(contractId, "get_state", [], pub),
          safeRead(readContract<PoolConfig>(contractId, "get_config", [], pub)),
          safeRead(readContract<boolean>(contractId, "check_conservation", [], pub)),
          ...CORE_QUOTE_ASSETS.map((sym) =>
            readContract<OracleQuote>(contractId, "get_live_quote", [scSym(sym)], pub).catch(() => null)
          ),
        ]);

        if (reqId !== reqIdRef.current) return;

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

        if (reqId !== reqIdRef.current) return;

        const buckets = rawBuckets.filter((b): b is LeverageBucket => b !== null);
        const predictions = rawPreds.filter((p): p is PredictionMarket => p !== null);

        // Fetch live quotes for any additional permissionlessly launched assets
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
              readContract<OracleQuote>(contractId, "get_live_quote", [scSym(sym)], pub).catch(() => null)
            )
          );
          if (reqId !== reqIdRef.current) return;
          extraList.forEach((sym, i) => {
            const q = extraResults[i];
            if (q) quotes[sym] = q;
          });
        }

        let userLpRes: { ok: true; value: bigint } | { ok: false } = { ok: true, value: 0n };
        let userXlmBal: bigint | null = null;
        let pqRes: { ok: true; value: PqVaultLock | null } | { ok: false } = { ok: true, value: null };
        const userBucketShares: Record<number, bigint> = {};
        let userPredictionPositions: Record<number, UserPredictionPosition> | null = {};

        if (pub) {
          const [lpR, xlmBal, pqR, predPos, ...bShares] = await Promise.all([
            safeRead(readContract<bigint>(contractId, "get_lp_shares", [scAddr(pub)], pub)),
            readAccountXlmBalance(pub),
            safeRead(readContract<PqVaultLock | null>(contractId, "get_pq_vault", [scAddr(pub)], pub)),
            readUserPredictionPositions(contractId, pub, predictions),
            ...buckets.map((b) =>
              safeRead(readContract<bigint>(contractId, "get_bucket_shares", [scU32(Number(b.id)), scAddr(pub)], pub))
            ),
          ]);
          if (reqId !== reqIdRef.current) return;
          userLpRes = lpR;
          userXlmBal = xlmBal;
          pqRes = pqR;
          userPredictionPositions = predPos;
          buckets.forEach((b, idx) => {
            const r = bShares[idx];
            if (r?.ok) {
              userBucketShares[Number(b.id)] = r.value;
            }
          });
        }

        if (reqId !== reqIdRef.current) return;
        const stillMatchesWallet =
          Boolean(pub) && (overridePub !== undefined || walletPubRef.current === pub);

        setData((prev) => {
          const mergeById = <T extends { id: bigint | number }>(
            prevList: T[],
            fetched: T[],
            expectedCount: number
          ): T[] => {
            if (expectedCount === 0) return [];
            if (fetched.length >= expectedCount) return fetched;
            if (fetched.length === 0) return prevList;
            const byId = new Map<number, T>();
            for (const item of prevList) byId.set(Number(item.id), item);
            for (const item of fetched) byId.set(Number(item.id), item);
            return Array.from(byId.values()).sort((a, b) => Number(a.id) - Number(b.id));
          };

          return {
            poolState: st,
            poolConfig: cfgRes.ok ? cfgRes.value : prev.poolConfig,
            conserved: consRes.ok ? consRes.value : prev.conserved,
            quotes: { ...prev.quotes, ...quotes },
            buckets: mergeById(prev.buckets, buckets, bucketCount),
            predictions: mergeById(prev.predictions, predictions, predCount),
            userBucketShares: stillMatchesWallet ? { ...prev.userBucketShares, ...userBucketShares } : {},
            userPredictionPositions: stillMatchesWallet
              ? userPredictionPositions !== null
                ? predictions.length >= predCount
                  ? userPredictionPositions
                  : { ...prev.userPredictionPositions, ...userPredictionPositions }
                : prev.userPredictionPositions
              : {},
            userLpShares: stillMatchesWallet ? (userLpRes.ok ? userLpRes.value : prev.userLpShares) : 0n,
            userXlmBalance: stillMatchesWallet
              ? userXlmBal !== null
                ? userXlmBal
                : prev.userXlmBalance
              : null,
            pqLock: stillMatchesWallet ? (pqRes.ok ? pqRes.value : prev.pqLock) : null,
            lastSyncedAt: Date.now(),
          };
        });
        setError(null);
        setStatus("ready");
      } catch (err) {
        if (reqId !== reqIdRef.current) return;
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        setStatus((prev) => (prev === "ready" ? "ready" : "error"));
      } finally {
        if (reqId === reqIdRef.current) {
          setRefreshing(false);
        }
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
