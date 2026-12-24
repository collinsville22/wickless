import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, ExternalLink } from "lucide-react";
import deployment from "../../../deployments/testnet.json";
import { KeyedStressReplay } from "./components/charts/WickStressChart";
import { ActivityDrawer, ActivityEntry } from "./components/chrome/ActivityDrawer";
import { Header } from "./components/chrome/Header";
import { ReceiptNotice, ReceiptToast } from "./components/chrome/ReceiptToast";
import { AssetLibraryModal } from "./components/common/AssetLibraryModal";
import { EarnDesk } from "./components/desks/EarnDesk";
import { PqVaultDesk } from "./components/desks/PqVaultDesk";
import { PredictDesk } from "./components/desks/PredictDesk";
import { TradeDesk } from "./components/desks/TradeDesk";
import { useUrlTab } from "./hooks/useUrlTab";
import { useWicklessData } from "./hooks/useWicklessData";
import { getAssetMeta } from "./lib/assets";
import { translateSorobanError } from "./lib/errors";
import { formatXlm, middleTruncate } from "./lib/format";
import {
  bytesEqual,
  connectFreighterWallet,
  encodeMuxedContractW,
  ensureDemoWallet,
  EXPLORER_CONTRACT_BASE,
  getOrCreatePqKeypair,
  invokeContract,
  PoolState,
  PqVaultLock,
  readContract,
  readExistingPqKeypair,
  resetDemoWallet,
  rpcServer,
  scAddr,
  scBytes,
  scI128,
  scOptBytes,
  scStr,
  scSym,
  scU32,
  scU64,
  scVecI128,
  signPqVaultAction,
  StressReplayResult,
  WalletSession,
  xlmToStroops,
} from "./lib/stellar";
import { parseMuxId } from "./lib/validators";

const CONTRACT_ID = deployment.contractId;
const NATIVE_TOKEN_ID = deployment.nativeToken;
const ACTIVITY_STORAGE_KEY = `wickless_activity_v2:${CONTRACT_ID}`;

function loadSavedActivity(): ActivityEntry[] {
  try {
    const raw = localStorage.getItem(ACTIVITY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ActivityEntry[];
    return Array.isArray(parsed) ? parsed.slice(0, 30) : [];
  } catch {
    return [];
  }
}

export default function App() {
  const { tab, marketId, setTab, setMarketId } = useUrlTab();
  const [wallet, setWallet] = useState<WalletSession | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [stressBusy, setStressBusy] = useState<boolean>(false);
  const busyRef = useRef<boolean>(false);
  const [receipt, setReceipt] = useState<ReceiptNotice | null>(null);
  const [stressReplay, setStressReplay] = useState<KeyedStressReplay | null>(null);
  const [muxIdStr, setMuxIdStr] = useState<string>("42");

  const [selectedBucketId, setSelectedBucketId] = useState<number>(0);
  const [libraryOpen, setLibraryOpen] = useState<boolean>(false);
  const [activityOpen, setActivityOpen] = useState<boolean>(false);
  const [activity, setActivity] = useState<ActivityEntry[]>(loadSavedActivity);
  const handleCloseLibrary = useCallback(() => setLibraryOpen(false), []);
  const handleCloseActivity = useCallback(() => setActivityOpen(false), []);

  const muxIdBigInt = useMemo(() => {
    const parsed = parseMuxId(muxIdStr);
    return parsed.ok ? parsed.value : null;
  }, [muxIdStr]);

  const { status, refreshing, error, data, muxLpTotal, nowSec, refresh, mergeQuotes } =
    useWicklessData(CONTRACT_ID, wallet?.publicKey, muxIdBigInt, Boolean(busy));

  // Count actionable claimable prediction payouts (only banner worth showing above the fold!)
  const claimableCount = useMemo(() => {
    if (!wallet) return 0;
    let count = 0;
    for (const m of data.predictions) {
      if (!m.resolved) continue;
      const pos = data.userPredictionPositions[Number(m.id)];
      if (!pos || pos.claimed || pos.totalStake <= 0n) continue;
      const winStake = pos.stakesByOutcome[Number(m.winning_outcome)] ?? 0n;
      const winPool = m.outcome_stakes[Number(m.winning_outcome)] ?? 0n;
      if (winStake > 0n || winPool === 0n) count += 1;
    }
    return count;
  }, [wallet, data.predictions, data.userPredictionPositions]);

  const recordActivity = useCallback((label: string, notice: ReceiptNotice) => {
    const hashes = notice.txHashes?.length
      ? notice.txHashes
      : notice.txHash
      ? [notice.txHash]
      : [];
    const entry: ActivityEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      tsSec: Math.floor(Date.now() / 1000),
      label,
      tone: notice.tone,
      title: notice.title,
      detail: notice.detail,
      txHashes: hashes,
    };
    setActivity((prev) => {
      const next = [entry, ...prev].slice(0, 30);
      try {
        localStorage.setItem(ACTIVITY_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota
      }
      return next;
    });
  }, []);

  const clearActivity = useCallback(() => {
    setActivity([]);
    try {
      localStorage.removeItem(ACTIVITY_STORAGE_KEY);
    } catch {
      // ignore
    }
  }, []);

  // Global keyboard shortcuts: / or Cmd/Ctrl+K -> Asset Library, A -> Activity, 1-4 -> Desks
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setActivityOpen(false);
        setLibraryOpen((v) => !v);
        return;
      }
      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (inEditable || e.metaKey || e.ctrlKey || e.altKey || libraryOpen) return;

      if (e.key.toLowerCase() === "a") {
        e.preventDefault();
        setActivityOpen((v) => !v);
        return;
      }
      if (activityOpen) return;

      if (e.key === "/") {
        e.preventDefault();
        setLibraryOpen(true);
      } else if (e.key === "1") {
        setTab("trade");
      } else if (e.key === "2") {
        setTab("predict");
      } else if (e.key === "3") {
        setTab("earn");
      } else if (e.key === "4") {
        setTab("vault");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [setTab, libraryOpen, activityOpen]);

  const ensureSigner = useCallback(async (): Promise<WalletSession> => {
    if (wallet) return wallet;
    const demo = await ensureDemoWallet();
    setWallet(demo);
    return demo;
  }, [wallet]);

  const runAction = useCallback(
    async <T,>(
      label: string,
      fn: (w: WalletSession) => Promise<{ notice: ReceiptNotice; value?: T }>
    ): Promise<T | null> => {
      if (busyRef.current) return null;
      busyRef.current = true;
      setBusy(label);
      setReceipt(null);
      try {
        const w = await ensureSigner();
        const { notice, value } = await fn(w);
        setReceipt(notice);
        recordActivity(label, notice);
        await refresh(w.publicKey);
        return notice.tone !== "err" ? (value ?? null) : null;
      } catch (err) {
        const translated = translateSorobanError(err);
        const errNotice: ReceiptNotice = {
          tone: "err",
          title: translated.headline,
          detail: translated.recovery,
          rawError: translated.raw,
        };
        setReceipt(errNotice);
        recordActivity(label, errNotice);
        return null;
      } finally {
        busyRef.current = false;
        setBusy(null);
      }
    },
    [ensureSigner, refresh, recordActivity]
  );

  // --- Wallet Controls ---
  const handleConnectFreighter = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy("Connect Freighter");
    try {
      const session = await connectFreighterWallet();
      setWallet(session);
      setReceipt({
        tone: "ok",
        title: "Freighter Wallet Connected",
        detail: `Active Testnet signer: ${middleTruncate(session.publicKey, 8, 6)}`,
      });
    } catch (err) {
      const translated = translateSorobanError(err);
      setReceipt({
        tone: "err",
        title: translated.headline,
        detail: translated.recovery,
        rawError: translated.raw,
      });
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  const handleConnectDemo = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy("Demo Sponsor");
    try {
      const session = await ensureDemoWallet();
      setWallet(session);
      setReceipt({
        tone: "ok",
        title: "Demo Wallet Ready",
        detail: `Auto-funded Stellar Testnet account ${middleTruncate(session.publicKey, 8, 6)}. Ready for 1-click transactions.`,
      });
    } catch (err) {
      const translated = translateSorobanError(err);
      setReceipt({
        tone: "err",
        title: translated.headline,
        detail: translated.recovery,
        rawError: translated.raw,
      });
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  const handleResetDemo = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy("Reset Demo");
    try {
      const session = await resetDemoWallet();
      setWallet(session);
      setReceipt({
        tone: "ok",
        title: "Fresh Demo Account Funded",
        detail: `Created and funded new Testnet account ${middleTruncate(session.publicKey, 8, 6)} with 10,000 XLM via Friendbot.`,
      });
    } catch (err) {
      const translated = translateSorobanError(err);
      setReceipt({
        tone: "err",
        title: translated.headline,
        detail: translated.recovery,
        rawError: translated.raw,
      });
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  const handleDisconnect = () => {
    if (busyRef.current) return;
    setWallet(null);
    setReceipt({
      tone: "ok",
      title: "Wallet Disconnected",
      detail: "Switched to read-only Testnet inspection mode.",
    });
  };

  // --- Live Proof & Refusal Actions ---
  const handleTryLiveTrade = () =>
    void runAction("Try Live Trade", async (w) => {
      const muxW = encodeMuxedContractW(CONTRACT_ID, 42n);
      const dep = await invokeContract(w, CONTRACT_ID, "deposit_lp_muxed", [
        scAddr(w.publicKey),
        scAddr(muxW),
        scI128(xlmToStroops(100)),
      ]);
      const buy = await invokeContract(w, CONTRACT_ID, "buy_token", [
        scAddr(w.publicKey),
        scU32(0),
        scI128(xlmToStroops(50)),
      ]);
      return {
        notice: {
          tone: "ok",
          title: "Live Testnet Trade Executed",
          detail:
            "Routed 100 XLM via CAP-0084 W... muxed address into the Earn Pool and bought 50 XLM of BTC3L priced by live Reflector + RedStone feeds.",
          txHashes: [dep.txHash, buy.txHash],
        },
      };
    });

  const handleTestUnsignedRefusal = () =>
    void runAction("Test On-Chain Refusal", async (w) => {
      const curLp = await readContract<bigint>(
        CONTRACT_ID,
        "get_lp_shares",
        [scAddr(w.publicKey)],
        w.publicKey
      ).catch(() => 0n);
      if (curLp === 0n) {
        await invokeContract(w, CONTRACT_ID, "deposit_lp", [
          scAddr(w.publicKey),
          scI128(xlmToStroops(50)),
        ]);
      }
      const existingLock = await readContract<PqVaultLock | null>(
        CONTRACT_ID,
        "get_pq_vault",
        [scAddr(w.publicKey)],
        w.publicKey
      ).catch(() => null);
      let lockTxHash: string | undefined;
      if (!existingLock?.locked) {
        const pq = getOrCreatePqKeypair();
        const lockRes = await invokeContract(w, CONTRACT_ID, "enable_pq_vault", [
          scAddr(w.publicKey),
          scBytes(pq.publicKey),
        ]);
        lockTxHash = lockRes.txHash;
      }
      try {
        await invokeContract(w, CONTRACT_ID, "withdraw_lp", [
          scAddr(w.publicKey),
          scI128(1_000_000n),
          scOptBytes(null),
        ]);
        return {
          notice: {
            tone: "err",
            title: "Unexpectedly allowed unsigned withdrawal",
            detail: "The locked vault should have rejected a withdrawal without an ML-DSA-65 signature.",
          },
        };
      } catch (refusalErr) {
        const translated = translateSorobanError(refusalErr);
        if (translated.code !== 15) throw refusalErr;
        return {
          notice: {
            tone: "refusal",
            title: `On-Chain Refusal Verified — ${translated.headline}`,
            detail:
              "Verified ML-DSA-65 Vault Lock is enabled on Stellar Testnet, then attempted an unsigned withdrawal. Soroban rejected it with Error #15 (VaultLocked).",
            txHash: lockTxHash,
            rawError: translated.raw,
          },
        };
      }
    });

  const handleTestCapRefusal = () =>
    void runAction("Test Cap Refusal", async (w) => {
      const liveState =
        data.poolState ?? (await readContract<PoolState>(CONTRACT_ID, "get_state", [], w.publicKey));
      const baseLp = liveState.lp_xlm;
      if (baseLp <= 0n) {
        throw new Error("Live Earn Pool liquidity is zero — deposit LP liquidity before testing the exposure cap.");
      }
      const oversized = baseLp * 2n;
      try {
        await readContract(
          CONTRACT_ID,
          "buy_token",
          [scAddr(w.publicKey), scU32(0), scI128(oversized)],
          w.publicKey
        );
        return {
          notice: {
            tone: "err",
            title: "Expected exposure cap refusal",
            detail: "Oversized order should have exceeded the 80% exposure cap.",
          },
        };
      } catch (refusalErr) {
        const translated = translateSorobanError(refusalErr);
        if (translated.code !== 8) throw refusalErr;
        return {
          notice: {
            tone: "refusal",
            title: `On-Chain Refusal Verified — ${translated.headline}`,
            detail: `Simulated a ${formatXlm(oversized, 0)} XLM leveraged order against live Testnet pool depth. Soroban enforced the 80% safety cap (Error #8).`,
            rawError: translated.raw,
          },
        };
      }
    });

  // --- Trade Desk Actions ---
  const handleBuyToken = (bucketId: number, amountStroops: bigint) =>
    void runAction("Buy Token", async (w) => {
      const res = await invokeContract(w, CONTRACT_ID, "buy_token", [
        scAddr(w.publicKey),
        scU32(bucketId),
        scI128(amountStroops),
      ]);
      const bucket = data.buckets.find((b) => Number(b.id) === bucketId);
      const name = bucket?.name ?? `Token #${bucketId}`;
      const feedDesc =
        bucket && getAssetMeta(bucket.asset).hasRedstone
          ? "Reflector + RedStone 2-source median"
          : "live Reflector SEP-40 oracle";
      return {
        notice: {
          tone: "ok",
          title: `Bought ${formatXlm(amountStroops, 2)} XLM of ${name}`,
          detail: `Zero liquidation · 80% safety cap and ${feedDesc} verified on-chain.`,
          txHash: res.txHash,
        },
      };
    });

  const handleSellToken = (bucketId: number, shares: bigint) =>
    void runAction("Sell Token", async (w) => {
      let sig: Uint8Array | null = null;
      const liveLock = await readContract<PqVaultLock | null>(
        CONTRACT_ID,
        "get_pq_vault",
        [scAddr(w.publicKey)],
        w.publicKey
      ).catch(() => data.pqLock);
      if (liveLock?.locked) {
        const pq = readExistingPqKeypair();
        if (!pq || !bytesEqual(liveLock.pq_pk, pq.publicKey)) {
          throw new Error(
            "Error(Contract, #16): Local browser ML-DSA-65 key does not match the on-chain PQ Vault lock."
          );
        }
        sig = signPqVaultAction(
          CONTRACT_ID,
          w.publicKey,
          liveLock.nonce,
          2,
          bucketId,
          shares,
          pq.secretKey
        );
      }
      const res = await invokeContract(w, CONTRACT_ID, "sell_token", [
        scAddr(w.publicKey),
        scU32(bucketId),
        scI128(shares),
        scOptBytes(sig),
      ]);
      const bucket = data.buckets.find((b) => Number(b.id) === bucketId);
      const name = bucket?.name ?? `Token #${bucketId}`;
      const feedDesc =
        bucket && getAssetMeta(bucket.asset).hasRedstone
          ? "Reflector + RedStone 2-source median"
          : "live Reflector SEP-40 oracle";
      return {
        notice: {
          tone: "ok",
          title: `Sold ${formatXlm(shares, 2)} ${name}`,
          detail: sig
            ? "Verified 3,309 B NIST ML-DSA-65 post-quantum signature on-chain and settled to XLM."
            : `Settled directly back to Native XLM via ${feedDesc}.`,
          txHash: res.txHash,
        },
      };
    });

  const handleSyncToken = (bucketId: number) =>
    void runAction("Sync Token NAV", async (w) => {
      const res = await invokeContract(w, CONTRACT_ID, "sync_token", [scU32(bucketId)]);
      const name = data.buckets.find((b) => Number(b.id) === bucketId)?.name ?? `Token #${bucketId}`;
      return {
        notice: {
          tone: "ok",
          title: `Synced ${name} NAV On-Chain`,
          detail: "Rebalanced bucket PnL and updated 300s slew-clamped EMA from live Stellar oracle feeds.",
          txHash: res.txHash,
        },
      };
    });

  const handleLaunchToken = (symbol: string, asset: string, leverage: number): Promise<number | null> =>
    runAction<number>("Launch Token", async (w) => {
      const res = await invokeContract(w, CONTRACT_ID, "launch_token", [
        scAddr(w.publicKey),
        scSym(symbol),
        scSym(asset),
        scI128(BigInt(leverage)),
      ]);
      const bucketId = res.result != null ? Number(res.result) : undefined;
      return {
        value: bucketId,
        notice: {
          tone: "ok",
          title: `Launched ${symbol} Permissionlessly`,
          detail: `Verified live ${asset} Stellar oracle feed on-chain. Shares the unified Earn Pool and 80% cap.`,
          txHash: res.txHash,
        },
      };
    });

  const handleRunStress = async (asset: string, crashBps: number) => {
    setStressBusy(true);
    try {
      const start =
        data.quotes[asset]?.median_price_e7 ??
        data.buckets.find((b) => b.asset === asset)?.last_price_e7;
      if (!start) {
        setReceipt({
          tone: "err",
          title: `No live ${asset} oracle quote available`,
          detail: "Sync live oracle feeds and try again.",
        });
        return;
      }
      const res = await readContract<StressReplayResult>(CONTRACT_ID, "simulate_wick_stress", [
        scI128(start),
        scI128(BigInt(crashBps)),
      ]);
      setStressReplay({ asset, crashBps, result: res });
    } catch (err) {
      const translated = translateSorobanError(err);
      setReceipt({
        tone: "err",
        title: translated.headline,
        detail: translated.recovery,
        rawError: translated.raw,
      });
    } finally {
      setStressBusy(false);
    }
  };

  // --- Predict Desk Actions ---
  const handleBet = (marketId: number, outcome: number, amountStroops: bigint) =>
    void runAction("Place Bet", async (w) => {
      const res = await invokeContract(w, CONTRACT_ID, "bet_prediction", [
        scAddr(w.publicKey),
        scU32(marketId),
        scU32(outcome),
        scI128(amountStroops),
      ]);
      return {
        notice: {
          tone: "ok",
          title: `Bet ${formatXlm(amountStroops, 2)} XLM on Market #${marketId}`,
          detail: "1.0% fee routed to Earn Pool LPs · 0-stroop balance conservation verified.",
          txHash: res.txHash,
        },
      };
    });

  const handleCreateMarket = (params: {
    kind: 0 | 1 | 2;
    asset: string;
    title: string;
    thresholdsE7: bigint[];
    outcomeCount: number;
    durationSec: number;
    exactExpiryTs?: number;
  }): Promise<number | null> =>
    runAction<number>("Create Market", async (w) => {
      let ledgerNow = Math.floor(Date.now() / 1000);
      try {
        const latest = await rpcServer.getLatestLedger();
        const closeTime = (latest as unknown as { closeTime?: number | string }).closeTime;
        if (closeTime) {
          const parsed = Number(closeTime);
          if (Number.isFinite(parsed) && parsed > 1_700_000_000) ledgerNow = parsed;
        }
      } catch {
        // fallback to local wall clock + max known ledger timestamps
      }
      const baseNow = Math.max(
        ledgerNow,
        Math.floor(Date.now() / 1000),
        Number(data.poolState?.ema_depth_ts ?? 0n)
      );
      const expiry =
        params.exactExpiryTs && params.exactExpiryTs > baseNow + 30
          ? BigInt(params.exactExpiryTs)
          : BigInt(baseNow + Math.max(60, params.durationSec));
      const res = await invokeContract(w, CONTRACT_ID, "create_prediction", [
        scAddr(w.publicKey),
        scStr(params.title),
        scU32(params.kind),
        scSym(params.asset),
        scVecI128(params.thresholdsE7),
        scU32(params.outcomeCount),
        scU64(expiry),
      ]);
      const marketId = res.result != null ? Number(res.result) : undefined;
      return {
        value: marketId,
        notice: {
          tone: "ok",
          title: "Created Permissionless Prediction Market",
          detail:
            params.kind === 2
              ? "Resolves via open bonded proposal + dispute window."
              : getAssetMeta(params.asset).hasRedstone
              ? `Auto-settles on-chain via live ${params.asset} Reflector + RedStone 2-source median.`
              : `Auto-settles on-chain via live ${params.asset} Reflector SEP-40 oracle.`,
          txHash: res.txHash,
        },
      };
    });

  const handleResolvePrice = (marketId: number) =>
    void runAction("Resolve Price Market", async (w) => {
      const res = await invokeContract(w, CONTRACT_ID, "resolve_price_prediction", [scU32(marketId)]);
      const m = data.predictions.find((p) => Number(p.id) === marketId);
      const feedDesc =
        m && getAssetMeta(m.asset).hasRedstone
          ? "live Reflector + RedStone 2-source median"
          : "live Reflector SEP-40 oracle";
      return {
        notice: {
          tone: "ok",
          title: `Market #${marketId} Settled`,
          detail: `Winning outcome locked on-chain from ${feedDesc}.`,
          txHash: res.txHash,
        },
      };
    });

  const handleProposeOutcome = (marketId: number, outcome: number) =>
    void runAction("Propose Outcome", async (w) => {
      const res = await invokeContract(w, CONTRACT_ID, "propose_event_outcome", [
        scAddr(w.publicKey),
        scU32(marketId),
        scU32(outcome),
      ]);
      const bondLabel = data.poolConfig ? `${formatXlm(data.poolConfig.bond_amount, 0)} XLM` : "Proposer";
      return {
        notice: {
          tone: "ok",
          title: `Outcome Proposed for Market #${marketId}`,
          detail: `${bondLabel} bond posted on-chain. Dispute window is open.`,
          txHash: res.txHash,
        },
      };
    });

  const handleChallengeOutcome = (marketId: number) =>
    void runAction("Challenge Outcome", async (w) => {
      const res = await invokeContract(w, CONTRACT_ID, "challenge_event_outcome", [
        scAddr(w.publicKey),
        scU32(marketId),
      ]);
      const bondLabel = data.poolConfig ? `${formatXlm(data.poolConfig.bond_amount, 0)} XLM` : "Challenger";
      return {
        notice: {
          tone: "refusal",
          title: `Disputed Proposal on Market #${marketId}`,
          detail: `${bondLabel} bond matched on-chain. Testnet referee keys are burned for trustlessness; full stake + bond refund unlocks after 24h.`,
          txHash: res.txHash,
        },
      };
    });

  const handleFinalizeOutcome = (marketId: number) =>
    void runAction("Finalize Outcome", async (w) => {
      const res = await invokeContract(w, CONTRACT_ID, "finalize_event_outcome", [scU32(marketId)]);
      return {
        notice: {
          tone: "ok",
          title: `Finalized Market #${marketId}`,
          detail: "Unchallenged outcome finalized and proposer bond returned.",
          txHash: res.txHash,
        },
      };
    });

  const handleClaimPayout = (marketId: number) =>
    void runAction("Claim Payout", async (w) => {
      const res = await invokeContract(w, CONTRACT_ID, "claim_prediction", [
        scAddr(w.publicKey),
        scU32(marketId),
      ]);
      return {
        notice: {
          tone: "ok",
          title: `Claimed Winnings from Market #${marketId}`,
          detail: "Payout transferred directly to your Stellar account.",
          txHash: res.txHash,
        },
      };
    });

  const handleRefundMarket = (marketId: number) =>
    void runAction("Claim Refund", async (w) => {
      const res = await invokeContract(w, CONTRACT_ID, "refund_prediction", [
        scAddr(w.publicKey),
        scU32(marketId),
      ]);
      return {
        notice: {
          tone: "ok",
          title: `Emergency Refund Claimed (#${marketId})`,
          detail: "Full stake returned after 24-hour unresolved grace period.",
          txHash: res.txHash,
        },
      };
    });

  // --- Earn Desk Actions ---
  const handleDepositLp = (amountStroops: bigint, useMuxed: boolean, muxId: bigint) =>
    void runAction("Deposit Earn Pool", async (w) => {
      if (useMuxed) {
        const muxW = encodeMuxedContractW(CONTRACT_ID, muxId);
        const res = await invokeContract(w, CONTRACT_ID, "deposit_lp_muxed", [
          scAddr(w.publicKey),
          scAddr(muxW),
          scI128(amountStroops),
        ]);
        return {
          notice: {
            tone: "ok",
            title: `Deposited ${formatXlm(amountStroops, 2)} XLM via CAP-0084`,
            detail: `Routed to muxed sub-account #${muxId.toString()} (${middleTruncate(muxW, 10, 8)}).`,
            txHash: res.txHash,
          },
        };
      }
      const res = await invokeContract(w, CONTRACT_ID, "deposit_lp", [
        scAddr(w.publicKey),
        scI128(amountStroops),
      ]);
      return {
        notice: {
          tone: "ok",
          title: `Deposited ${formatXlm(amountStroops, 2)} XLM to Earn Pool`,
          detail: "Earning 80% of leveraged token and prediction market fees.",
          txHash: res.txHash,
        },
      };
    });

  const handleWithdrawLp = (shares: bigint) =>
    void runAction("Withdraw Earn Pool", async (w) => {
      let sig: Uint8Array | null = null;
      const liveLock = await readContract<PqVaultLock | null>(
        CONTRACT_ID,
        "get_pq_vault",
        [scAddr(w.publicKey)],
        w.publicKey
      ).catch(() => data.pqLock);
      if (liveLock?.locked) {
        const pq = readExistingPqKeypair();
        if (!pq || !bytesEqual(liveLock.pq_pk, pq.publicKey)) {
          throw new Error(
            "Error(Contract, #16): Local browser ML-DSA-65 key does not match the on-chain PQ Vault lock."
          );
        }
        sig = signPqVaultAction(
          CONTRACT_ID,
          w.publicKey,
          liveLock.nonce,
          1,
          0,
          shares,
          pq.secretKey
        );
      }
      const res = await invokeContract(w, CONTRACT_ID, "withdraw_lp", [
        scAddr(w.publicKey),
        scI128(shares),
        scOptBytes(sig),
      ]);
      return {
        notice: {
          tone: "ok",
          title: `Withdrew ${formatXlm(shares, 2)} LP shares`,
          detail: sig
            ? "Verified 3,309 B NIST ML-DSA-65 signature on-chain before transferring XLM."
            : "Redeemed LP shares to Native XLM while respecting the 20% idle buffer.",
          txHash: res.txHash,
        },
      };
    });

  // --- PQ Vault Desk Actions ---
  const handleEnablePqVault = () =>
    void runAction("Arm PQ Vault", async (w) => {
      const pq = getOrCreatePqKeypair();
      const res = await invokeContract(w, CONTRACT_ID, "enable_pq_vault", [
        scAddr(w.publicKey),
        scBytes(pq.publicKey),
      ]);
      return {
        notice: {
          tone: "ok",
          title: "Post-Quantum Vault Lock Armed",
          detail:
            "Registered 1,952 B NIST FIPS 204 public key on Stellar Protocol 30.",
          txHash: res.txHash,
        },
      };
    });

  const handleUnlockPqVault = () =>
    void runAction("Unlock PQ Vault", async (w) => {
      const liveLock = await readContract<PqVaultLock | null>(
        CONTRACT_ID,
        "get_pq_vault",
        [scAddr(w.publicKey)],
        w.publicKey
      ).catch(() => data.pqLock);
      const pq = readExistingPqKeypair();
      if (!pq || (liveLock && !bytesEqual(liveLock.pq_pk, pq.publicKey))) {
        throw new Error(
          "Error(Contract, #16): Local browser ML-DSA-65 key does not match the on-chain PQ Vault lock."
        );
      }
      const nonce = liveLock?.nonce ?? 0n;
      const sig = signPqVaultAction(CONTRACT_ID, w.publicKey, nonce, 3, 0, 0n, pq.secretKey);
      const res = await invokeContract(w, CONTRACT_ID, "unlock_pq_vault", [
        scAddr(w.publicKey),
        scBytes(sig),
      ]);
      return {
        notice: {
          tone: "ok",
          title: "Post-Quantum Vault Unlocked",
          detail:
            "Stellar Protocol 30 env.crypto().ml_dsa_65_verify validated your 3,309 B signature.",
          txHash: res.txHash,
        },
      };
    });

  return (
    <div className="app-frame">
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      <Header
        activeTab={tab}
        onSelectTab={setTab}
        status={status}
        quotes={data.quotes}
        nowSec={nowSec}
        pqLocked={Boolean(data.pqLock?.locked)}
        wallet={wallet}
        walletXlm={data.userXlmBalance}
        poolState={data.poolState}
        buckets={data.buckets}
        userBucketShares={data.userBucketShares}
        userLpShares={data.userLpShares}
        predictions={data.predictions}
        userPredictionPositions={data.userPredictionPositions}
        activityCount={activity.length}
        refreshing={refreshing}
        busy={busy}
        onRefresh={() => void refresh()}
        onOpenActivity={() => setActivityOpen(true)}
        onJumpToBucket={(id) => {
          setSelectedBucketId(id);
          setTab("trade");
        }}
        onConnectFreighter={handleConnectFreighter}
        onConnectDemo={handleConnectDemo}
        onResetDemo={handleResetDemo}
        onDisconnect={handleDisconnect}
      />

      <main id="main-content" className="shell">
        {error && status === "error" && (
          <div className="receipt-toast err" role="alert">
            <div className="receipt-title">Unable to reach Stellar Testnet RPC</div>
            <div className="receipt-detail">{error}</div>
          </div>
        )}

        {claimableCount > 0 && tab !== "predict" && (
          <div className="claim-banner tray-enter" role="status">
            <span className="row-inline">
              <CheckCircle2 size={14} aria-hidden="true" />
              <span>
                You have {claimableCount} settled prediction {claimableCount === 1 ? "payout" : "payouts"} ready to claim.
              </span>
            </span>
            <button
              type="button"
              className="btn btn-sm interactive"
              onClick={() => setTab("predict")}
            >
              <span>Claim Now</span>
            </button>
          </div>
        )}

        <ReceiptToast receipt={receipt} onDismiss={() => setReceipt(null)} />

        <div key={tab} className="stage-swap" role="tabpanel" aria-labelledby={`tab-${tab}`}>
          {tab === "trade" && (
            <TradeDesk
              loading={status === "loading"}
              contractId={CONTRACT_ID}
              nativeTokenId={NATIVE_TOKEN_ID}
              selectedBucketId={selectedBucketId}
              onSelectBucket={setSelectedBucketId}
              onOpenLibrary={() => setLibraryOpen(true)}
              buckets={data.buckets}
              quotes={data.quotes}
              poolState={data.poolState}
              poolConfig={data.poolConfig}
              userBucketShares={data.userBucketShares}
              userXlmBalance={data.userXlmBalance}
              pqLock={data.pqLock}
              nowSec={nowSec}
              lastSyncedAt={data.lastSyncedAt}
              stressReplay={stressReplay}
              stressBusy={stressBusy}
              busy={busy}
              onBuyToken={handleBuyToken}
              onSellToken={handleSellToken}
              onSyncToken={handleSyncToken}
              onRunStress={handleRunStress}
              onTryLiveTrade={handleTryLiveTrade}
            />
          )}

          {tab === "predict" && (
            <PredictDesk
              loading={status === "loading"}
              contractId={CONTRACT_ID}
              nativeTokenId={NATIVE_TOKEN_ID}
              activeMarketId={marketId}
              overlayOpen={libraryOpen || activityOpen}
              onOpenMarket={setMarketId}
              predictions={data.predictions}
              userPredictionPositions={data.userPredictionPositions}
              quotes={data.quotes}
              poolConfig={data.poolConfig}
              userXlmBalance={data.userXlmBalance}
              nowSec={nowSec}
              lastSyncedAt={data.lastSyncedAt}
              busy={busy}
              onMergeQuotes={mergeQuotes}
              onBet={handleBet}
              onCreateMarket={handleCreateMarket}
              onResolvePrice={handleResolvePrice}
              onProposeOutcome={handleProposeOutcome}
              onChallengeOutcome={handleChallengeOutcome}
              onFinalizeOutcome={handleFinalizeOutcome}
              onClaimPayout={handleClaimPayout}
              onRefundMarket={handleRefundMarket}
            />
          )}

          {tab === "earn" && (
            <EarnDesk
              loading={status === "loading"}
              contractId={CONTRACT_ID}
              poolState={data.poolState}
              poolConfig={data.poolConfig}
              conserved={data.conserved}
              buckets={data.buckets}
              predictions={data.predictions}
              userLpShares={data.userLpShares}
              userXlmBalance={data.userXlmBalance}
              pqLock={data.pqLock}
              muxIdStr={muxIdStr}
              muxLpTotal={muxLpTotal}
              busy={busy}
              onMuxIdChange={setMuxIdStr}
              onJumpToBucket={(id) => {
                setSelectedBucketId(id);
                setTab("trade");
              }}
              onDepositLp={handleDepositLp}
              onWithdrawLp={handleWithdrawLp}
            />
          )}

          {tab === "vault" && (
            <PqVaultDesk
              loading={status === "loading"}
              pqLock={data.pqLock}
              poolState={data.poolState}
              poolConfig={data.poolConfig}
              nowSec={nowSec}
              busy={busy}
              onEnablePqVault={handleEnablePqVault}
              onUnlockPqVault={handleUnlockPqVault}
              onTestUnsignedRefusal={handleTestUnsignedRefusal}
              onTestCapRefusal={handleTestCapRefusal}
            />
          )}
        </div>

        <footer className="footer">
          <div className="row-inline">
            <span>WICKLESS · Stellar Testnet</span>
            <span>·</span>
            <a
              href={`${EXPLORER_CONTRACT_BASE}${CONTRACT_ID}`}
              target="_blank"
              rel="noreferrer"
              className="link-inline mono"
            >
              {middleTruncate(CONTRACT_ID, 8, 8)}
              <ExternalLink size={11} aria-hidden="true" />
            </a>
          </div>
          <div className="mono">
            {data.lastSyncedAt
              ? `Synced ${new Date(data.lastSyncedAt).toLocaleTimeString()}`
              : "Syncing…"}
          </div>
        </footer>
      </main>

      <AssetLibraryModal
        open={libraryOpen}
        buckets={data.buckets}
        quotes={data.quotes}
        poolConfig={data.poolConfig}
        busy={busy}
        onClose={handleCloseLibrary}
        onMergeQuotes={mergeQuotes}
        onSelectBucket={(id) => {
          setSelectedBucketId(id);
          setTab("trade");
        }}
        onLaunchToken={handleLaunchToken}
      />

      <ActivityDrawer
        open={activityOpen}
        items={activity}
        nowSec={nowSec}
        onClose={handleCloseActivity}
        onClear={clearActivity}
      />
    </div>
  );
}
