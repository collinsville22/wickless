import * as StellarSdk from "@stellar/stellar-sdk";
import {
  rpcServer,
  scAddr,
  scSym,
  TESTNET_HORIZON_URL,
  TESTNET_RPC_URL,
} from "./stellar";

export interface OnChainTapeItem {
  txHash: string;
  ledger: number;
  tsSec: number;
  method: string;
  actor: string;
  amountStroops: bigint;
  direction: "in" | "out" | "neutral";
  bucketId?: number;
  marketId?: number;
  outcome?: number;
  muxId?: bigint;
}

interface HydratedTxOp {
  method: string;
  actor: string;
  bucketId?: number;
  marketId?: number;
  outcome?: number;
}

const opCache = new Map<string, HydratedTxOp | null>();
let cachedTape: { contractId: string; fetchedAt: number; items: OnChainTapeItem[] } | null = null;

function parseSacValueJson(val: unknown): { amount: bigint; muxId?: bigint } {
  if (!val || typeof val !== "object") return { amount: 0n };
  const obj = val as Record<string, unknown>;
  if (typeof obj.i128 === "string" || typeof obj.i128 === "number") {
    return { amount: BigInt(obj.i128) };
  }
  if (Array.isArray(obj.map)) {
    let amount = 0n;
    let muxId: bigint | undefined;
    for (const entry of obj.map as Array<{ key?: Record<string, unknown>; val?: Record<string, unknown> }>) {
      const k = entry?.key?.symbol;
      if (k === "amount" && entry?.val?.i128 !== undefined) {
        amount = BigInt(entry.val.i128 as string | number);
      } else if (k === "to_muxed_id" && entry?.val?.u64 !== undefined) {
        muxId = BigInt(entry.val.u64 as string | number);
      }
    }
    return { amount, muxId };
  }
  return { amount: 0n };
}

async function hydrateTxOperation(txHash: string, contractId: string): Promise<HydratedTxOp | null> {
  if (opCache.has(txHash)) return opCache.get(txHash) ?? null;
  try {
    const res = await fetch(`${TESTNET_HORIZON_URL}/transactions/${encodeURIComponent(txHash)}/operations?limit=10`);
    if (!res.ok) {
      opCache.set(txHash, null);
      return null;
    }
    const json = (await res.json()) as {
      _embedded?: {
        records?: Array<{
          type?: string;
          source_account?: string;
          parameters?: Array<{ value: string }>;
        }>;
      };
    };
    const records = json._embedded?.records ?? [];
    for (const rec of records) {
      if (rec.type !== "invoke_host_function" || !Array.isArray(rec.parameters) || rec.parameters.length < 2) {
        continue;
      }
      const decoded = rec.parameters.map((p) => {
        try {
          return StellarSdk.scValToNative(StellarSdk.xdr.ScVal.fromXDR(p.value, "base64"));
        } catch {
          return null;
        }
      });
      if (String(decoded[0]) !== contractId) continue;
      const method = String(decoded[1] ?? "invoke");
      const actor = typeof decoded[2] === "string" && decoded[2].startsWith("G")
        ? decoded[2]
        : rec.source_account || "";

      const parsed: HydratedTxOp = { method, actor };
      if (method === "buy_token" || method === "sell_token") {
        if (decoded[3] !== null && decoded[3] !== undefined) parsed.bucketId = Number(decoded[3]);
      } else if (method === "sync_token") {
        if (decoded[2] !== null && decoded[2] !== undefined) parsed.bucketId = Number(decoded[2]);
      } else if (method === "bet_prediction" || method === "propose_event_outcome") {
        if (decoded[3] !== null && decoded[3] !== undefined) parsed.marketId = Number(decoded[3]);
        if (decoded[4] !== null && decoded[4] !== undefined) parsed.outcome = Number(decoded[4]);
      } else if (
        method === "claim_prediction" ||
        method === "refund_prediction" ||
        method === "challenge_event_outcome"
      ) {
        if (decoded[3] !== null && decoded[3] !== undefined) parsed.marketId = Number(decoded[3]);
      } else if (method === "resolve_price_prediction" || method === "finalize_event_outcome") {
        if (decoded[2] !== null && decoded[2] !== undefined) parsed.marketId = Number(decoded[2]);
      }

      opCache.set(txHash, parsed);
      return parsed;
    }
    opCache.set(txHash, null);
    return null;
  } catch {
    opCache.set(txHash, null);
    return null;
  }
}

/**
 * Reads REAL live Stellar Testnet transfers involving WICKLESS via Soroban RPC `getEvents`
 * on the Native XLM SAC (exact 4-segment topic filter), then hydrates exact contract method
 * and market/bucket IDs from Horizon operations. Zero backend, zero contract redeploy.
 */
export async function fetchOnChainProtocolTape(
  contractId: string,
  nativeTokenId: string,
  force = false
): Promise<OnChainTapeItem[]> {
  if (!force && cachedTape && cachedTape.contractId === contractId && Date.now() - cachedTape.fetchedAt < 25_000) {
    return cachedTape.items;
  }

  const latest = await rpcServer.getLatestLedger();
  const transferTopic = scSym("transfer").toXDR("base64");
  const contractTopic = scAddr(contractId).toXDR("base64");

  const queryEvents = async (startLedger: number) => {
    const res = await fetch(TESTNET_RPC_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "getEvents",
        params: {
          startLedger,
          xdrFormat: "json",
          pagination: { limit: 60 },
          filters: [
            {
              type: "contract",
              contractIds: [nativeTokenId],
              topics: [
                [transferTopic, "*", contractTopic, "*"],
                [transferTopic, contractTopic, "*", "*"],
              ],
            },
          ],
        },
      }),
    });
    return (await res.json()) as {
      result?: {
        events?: Array<{
          ledger: number;
          ledgerClosedAt?: string;
          txHash: string;
          topicJson?: Array<Record<string, unknown>>;
          valueJson?: unknown;
        }>;
      };
      error?: { message?: string };
    };
  };

  let startLedger = Math.max(1, latest.sequence - 16_000);
  let resp = await queryEvents(startLedger);

  if (resp.error?.message) {
    // Handle RPC retention window error gracefully
    const m = resp.error.message.match(/between\s+(\d+)\s+and/i);
    if (m) {
      startLedger = Number(m[1]) + 2;
      resp = await queryEvents(startLedger);
    } else {
      startLedger = Math.max(1, latest.sequence - 3500);
      resp = await queryEvents(startLedger);
    }
  }

  const rawEvents = resp.result?.events ?? [];
  // Keep newest first, deduplicating multiple transfers in the same tx by txHash
  const reversed = [...rawEvents].reverse();
  const uniqueByTx = new Map<
    string,
    {
      txHash: string;
      ledger: number;
      tsSec: number;
      direction: "in" | "out";
      actor: string;
      amount: bigint;
      muxId?: bigint;
    }
  >();

  for (const ev of reversed) {
    if (!ev.txHash || uniqueByTx.has(ev.txHash)) continue;
    const topics = ev.topicJson ?? [];
    const fromAddr = String(topics[1]?.address ?? "");
    const toAddr = String(topics[2]?.address ?? "");
    const direction: "in" | "out" = toAddr === contractId ? "in" : "out";
    const actor = direction === "in" ? fromAddr : toAddr;
    const { amount, muxId } = parseSacValueJson(ev.valueJson);
    const tsSec = ev.ledgerClosedAt ? Math.floor(Date.parse(ev.ledgerClosedAt) / 1000) : Math.floor(Date.now() / 1000);

    uniqueByTx.set(ev.txHash, {
      txHash: ev.txHash,
      ledger: ev.ledger,
      tsSec,
      direction,
      actor,
      amount,
      muxId,
    });
    if (uniqueByTx.size >= 18) break;
  }

  const baseItems = Array.from(uniqueByTx.values());
  const hydrated = await Promise.all(
    baseItems.map(async (item): Promise<OnChainTapeItem> => {
      const op = await hydrateTxOperation(item.txHash, contractId);
      return {
        txHash: item.txHash,
        ledger: item.ledger,
        tsSec: item.tsSec,
        method: op?.method ?? (item.direction === "in" ? "transfer_in" : "transfer_out"),
        actor: op?.actor || item.actor,
        amountStroops: item.amount,
        direction: item.direction,
        bucketId: op?.bucketId,
        marketId: op?.marketId,
        outcome: op?.outcome,
        muxId: item.muxId,
      };
    })
  );

  cachedTape = { contractId, fetchedAt: Date.now(), items: hydrated };
  return hydrated;
}
