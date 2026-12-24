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
  scAddr,
  scSym,
  scU32,
  scU64,
} from "../lib/stellar";

export interface WicklessLiveData {
  poolState: PoolState | null;
  poolConfig: PoolConfig | null;
  conserved: boolean | null;
  quotes: Record<string, OracleQuote>;
  buckets: LeverageBucket[];
  predictions: PredictionMarket[];
  userBucketShares: Record<number, bigint>;
  userLpShares: bigint;
  userXlmBalance: bigint | null;
  pqLock: PqVaultLock | null;
  muxLpTotal: bigint;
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
  userLpShares: 0n,
  userXlmBalance: null,
  pqLock: null,
  muxLpTotal: 0n,
  lastSyncedAt: null,
};

export function useWicklessData(contractId: string, walletPub: string | undefined, muxIdBigInt: bigint) {
  const [status, setStatus] = useState<LoadStatus>("loading");
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<WicklessLiveData>(EMPTY_DATA);
  const [nowSec, setNowSec] = useState<number>(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowSec(Math.floor(Date.now() / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const refresh = useCallback(
    async (overridePub?: string, overrideMuxId?: bigint) => {
      const pub = overridePub ?? walletPub;
      const muxId = overrideMuxId ?? muxIdBigInt;
      setRefreshing(true);
      try {
        const [st, cfg, cons, qBtc, qEth, qXlm, qEur, muxTotal] = await Promise.all([
          readContract<PoolState>(contractId, "get_state", [], pub),
          readContract<PoolConfig>(contractId, "get_config", [], pub).catch(() => null),
          readContract<boolean>(contractId, "check_conservation", [], pub).catch(() => null),
          readContract<OracleQuote>(contractId, "get_live_quote", [scSym("BTC")], pub).catch(() => null),
          readContract<OracleQuote>(contractId, "get_live_quote", [scSym("ETH")], pub).catch(() => null),
          readContract<OracleQuote>(contractId, "get_live_quote", [scSym("XLM")], pub).catch(() => null),
          readContract<OracleQuote>(contractId, "get_live_quote", [scSym("EUR")], pub).catch(() => null),
          readContract<bigint>(contractId, "get_mux_lp_total", [scU64(muxId)], pub).catch(() => 0n),
        ]);

        const quotes: Record<string, OracleQuote> = {};
        if (qBtc) quotes.BTC = qBtc;
        if (qEth) quotes.ETH = qEth;
        if (qXlm) quotes.XLM = qXlm;
        if (qEur) quotes.EUR = qEur;

        const bucketCount = Number(st.next_bucket_id);
        const predCount = Number(st.next_prediction_id);

        const bucketPromises = Array.from({ length: bucketCount }, (_, i) =>
          readContract<LeverageBucket>(contractId, "get_bucket", [scU32(i)], pub).catch(() => null)
        );
        const predPromises = Array.from({ length: predCount }, (_, i) =>
          readContract<PredictionMarket>(contractId, "get_prediction", [scU32(i)], pub).catch(() => null)
        );

        const [rawBuckets, rawPreds] = await Promise.all([
          Promise.all(bucketPromises),
          Promise.all(predPromises),
        ]);

        const buckets = rawBuckets.filter((b): b is LeverageBucket => b !== null);
        const predictions = rawPreds.filter((p): p is PredictionMarket => p !== null);

        let userLpShares = 0n;
        let userXlmBalance: bigint | null = null;
        let pqLock: PqVaultLock | null = null;
        const userBucketShares: Record<number, bigint> = {};

        if (pub) {
          const [lpSh, xlmBal, pq, ...bShares] = await Promise.all([
            readContract<bigint>(contractId, "get_lp_shares", [scAddr(pub)], pub).catch(() => 0n),
            readAccountXlmBalance(pub),
            readContract<PqVaultLock | null>(contractId, "get_pq_vault", [scAddr(pub)], pub).catch(() => null),
            ...buckets.map((b) =>
              readContract<bigint>(contractId, "get_bucket_shares", [scU32(Number(b.id)), scAddr(pub)], pub).catch(
                () => 0n
              )
            ),
          ]);
          userLpShares = lpSh;
          userXlmBalance = xlmBal;
          pqLock = pq;
          buckets.forEach((b, idx) => {
            userBucketShares[Number(b.id)] = bShares[idx] ?? 0n;
          });
        }

        setData({
          poolState: st,
          poolConfig: cfg,
          conserved: cons,
          quotes,
          buckets,
          predictions,
          userBucketShares,
          userLpShares,
          userXlmBalance,
          pqLock,
          muxLpTotal: muxTotal,
          lastSyncedAt: Date.now(),
        });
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
    [contractId, walletPub, muxIdBigInt]
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { status, refreshing, error, data, nowSec, refresh };
}
