import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import * as Freighter from "@stellar/freighter-api";
import * as StellarSdk from "@stellar/stellar-sdk";
import { getAssetMeta } from "./assets";

export { formatSmartUsdE7, formatUsdE7, formatXlm, xlmToStroops } from "./format";

export const TESTNET_RPC_URL = "https://soroban-testnet.stellar.org";
export const TESTNET_HORIZON_URL = "https://horizon-testnet.stellar.org";
export const NETWORK_PASSPHRASE = StellarSdk.Networks.TESTNET;
export const EXPLORER_TX_BASE = "https://stellar.expert/explorer/testnet/tx/";
export const EXPLORER_CONTRACT_BASE = "https://stellar.expert/explorer/testnet/contract/";

export const REFLECTOR_CEX_ID = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";
export const REFLECTOR_FX_ID = "CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W";

export const rpcServer = new StellarSdk.rpc.Server(TESTNET_RPC_URL);

export interface OracleQuote {
  median_price_e7: bigint;
  spread_bps: bigint;
  sources_used: number;
  latest_ts: bigint;
}

export interface PricePoint {
  priceUsd: number;
  priceE7: bigint;
  timestamp: number;
}

export interface OracleEndpoints {
  reflector_cex: string;
  reflector_pulse: string;
  reflector_fx: string;
  redstone_btc: string;
  redstone_eth: string;
  use_live_oracles: boolean;
}

export interface PoolConfig {
  token: string;
  admin: string;
  pq_referees: Uint8Array[];
  oracles: OracleEndpoints;
  max_spread_bps: bigint;
  max_stale_sec: bigint;
  base_fee_bps: bigint;
  bond_amount: bigint;
  challenge_window_sec: bigint;
  paused: boolean;
  anomaly_until: bigint;
}

export interface PoolState {
  lp_xlm: bigint;
  lp_total_shares: bigint;
  fee_reserve_xlm: bigint;
  ema_depth_xlm: bigint;
  ema_depth_ts: bigint;
  peak_lp_xlm_10m: bigint;
  peak_lp_ts: bigint;
  total_bucket_xlm: bigint;
  total_exposure_xlm: bigint;
  total_prediction_xlm: bigint;
  total_bonds_xlm: bigint;
  next_bucket_id: number;
  next_prediction_id: number;
}

export interface LeverageBucket {
  id: number;
  name: string;
  asset: string;
  target_lev: bigint;
  is_coin_margined: boolean;
  bucket_xlm: bigint;
  total_shares: bigint;
  last_price_e7: bigint;
  ema_price_e7: bigint;
  last_update_ts: bigint;
  cumulative_fees_xlm: bigint;
  rebalance_count: number;
}

export interface PredictionMarket {
  id: number;
  title: string;
  kind: number;
  asset: string;
  thresholds_e7: bigint[];
  outcome_count: number;
  expiry_ts: bigint;
  outcome_stakes: bigint[];
  total_staked_xlm: bigint;
  fee_xlm: bigint;
  resolved: boolean;
  cancelled?: boolean;
  winning_outcome: number;
  resolved_price_e7: bigint;
  proposal_active: boolean;
  proposed_outcome: number;
  proposer: string;
  proposer_bond: bigint;
  proposal_ts: bigint;
  disputed: boolean;
  challenger?: string;
  challenger_bond?: bigint;
}

export interface UserPredictionPosition {
  stakesByOutcome: bigint[];
  totalStake: bigint;
  claimed: boolean;
}

export interface PqVaultLock {
  pq_pk: Uint8Array;
  locked: boolean;
  nonce: bigint;
}

export interface StressReplayResult {
  start_price_e7: bigint;
  crash_price_e7: bigint;
  classic_5x_pnl_bps: bigint;
  classic_5x_liquidated: boolean;
  wickless_3x_nav_bps: bigint;
  wickless_liquidated: boolean;
}

export type SignerMode = "demo" | "freighter";

export interface WalletSession {
  mode: SignerMode;
  publicKey: string;
  demoSecret?: string;
}

const DEMO_STORAGE_KEY = "wickless_demo_secret_v1";
const PQ_STORAGE_KEY = "wickless_pq_keypair_v1";

export function encodeMuxedContractW(contractId: string, muxId: bigint): string {
  const rawContract = Buffer.from(StellarSdk.StrKey.decodeContract(contractId));
  const payload = Buffer.alloc(40);
  rawContract.copy(payload, 0);
  payload.writeBigUInt64BE(muxId, 32);

  if (typeof (StellarSdk.StrKey as unknown as Record<string, unknown>).encodeMuxedContract === "function") {
    return (StellarSdk.StrKey as unknown as { encodeMuxedContract: (b: Uint8Array) => string }).encodeMuxedContract(
      payload
    );
  }

  const versionByte = 22 << 3;
  const data = Buffer.concat([Buffer.from([versionByte]), payload]);
  let crc = 0x0000;
  for (const byte of data) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  const crcBuf = Buffer.alloc(2);
  crcBuf.writeUInt16LE(crc, 0);
  const full = Buffer.concat([data, crcBuf]);

  const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of full) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

async function fundViaFriendbot(publicKey: string): Promise<void> {
  try {
    await rpcServer.getAccount(publicKey);
    return;
  } catch {
    // Account does not exist on Testnet yet — drip via Friendbot
  }
  const res = await fetch(`https://friendbot.stellar.org?addr=${encodeURIComponent(publicKey)}`);
  if (!res.ok) {
    const txt = await res.text();
    if (!txt.includes("createAccountAlreadyExist")) {
      throw new Error(`Friendbot funding failed: ${txt.slice(0, 120)}`);
    }
  }
}

export async function ensureDemoWallet(): Promise<WalletSession> {
  let secret = localStorage.getItem(DEMO_STORAGE_KEY);
  let kp: StellarSdk.Keypair;
  if (secret) {
    try {
      kp = StellarSdk.Keypair.fromSecret(secret);
    } catch {
      kp = StellarSdk.Keypair.random();
      secret = kp.secret();
      localStorage.setItem(DEMO_STORAGE_KEY, secret);
    }
  } else {
    kp = StellarSdk.Keypair.random();
    secret = kp.secret();
    localStorage.setItem(DEMO_STORAGE_KEY, secret);
  }
  await fundViaFriendbot(kp.publicKey());
  return { mode: "demo", publicKey: kp.publicKey(), demoSecret: kp.secret() };
}

export async function resetDemoWallet(): Promise<WalletSession> {
  const kp = StellarSdk.Keypair.random();
  await fundViaFriendbot(kp.publicKey());
  localStorage.setItem(DEMO_STORAGE_KEY, kp.secret());
  return { mode: "demo", publicKey: kp.publicKey(), demoSecret: kp.secret() };
}

function extractFreighterError(err: unknown, fallback: string): string {
  if (!err) return fallback;
  if (typeof err === "string") return err;
  if (
    typeof err === "object" &&
    "message" in err &&
    typeof (err as { message?: unknown }).message === "string" &&
    (err as { message: string }).message.trim().length > 0
  ) {
    return (err as { message: string }).message;
  }
  return fallback;
}

export async function connectFreighterWallet(): Promise<WalletSession> {
  const conn = await Freighter.isConnected();
  if (!conn.isConnected) {
    throw new Error("Freighter extension not detected. Install Freighter or click Try Demo (10k XLM) for instant Testnet testing.");
  }
  const access = await Freighter.requestAccess();
  if (access.error || !access.address) {
    throw new Error(`Freighter access declined: ${extractFreighterError(access.error, "User declined")}`);
  }
  try {
    const net = await Freighter.getNetwork();
    if (net.network && net.network.toUpperCase() !== "TESTNET") {
      throw new Error(
        `Freighter is set to ${net.network}. Switch Freighter to Stellar Testnet or click Try Demo (10k XLM).`
      );
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes("Freighter is set to")) {
      throw err;
    }
  }
  return { mode: "freighter", publicKey: access.address };
}

export async function readAccountXlmBalance(publicKey: string): Promise<bigint | null> {
  try {
    const res = await fetch(`${TESTNET_HORIZON_URL}/accounts/${encodeURIComponent(publicKey)}`);
    if (!res.ok) return null;
    const json = (await res.json()) as {
      balances?: Array<{ asset_type: string; balance: string }>;
    };
    const native = json.balances?.find((b) => b.asset_type === "native");
    if (!native) return 0n;
    const [wholeStr, fracStr = ""] = native.balance.split(".");
    const whole = BigInt(wholeStr || "0");
    const frac = BigInt(fracStr.padEnd(7, "0").slice(0, 7));
    return whole * 10_000_000n + frac;
  } catch {
    return null;
  }
}

export function readExistingPqPublicKey(): Uint8Array | null {
  try {
    const saved = localStorage.getItem(PQ_STORAGE_KEY);
    if (!saved) return null;
    const parsed = JSON.parse(saved) as { pk?: string };
    if (!parsed.pk) return null;
    const pk = Uint8Array.from(Buffer.from(parsed.pk, "hex"));
    return pk.length === 1952 ? pk : null;
  } catch {
    return null;
  }
}

export function readExistingPqKeypair(): { publicKey: Uint8Array; secretKey: Uint8Array } | null {
  try {
    const saved = localStorage.getItem(PQ_STORAGE_KEY);
    if (!saved) return null;
    const parsed = JSON.parse(saved) as { pk?: string; sk?: string };
    if (!parsed.pk || !parsed.sk) return null;
    const publicKey = Uint8Array.from(Buffer.from(parsed.pk, "hex"));
    const secretKey = Uint8Array.from(Buffer.from(parsed.sk, "hex"));
    if (publicKey.length !== 1952 || secretKey.length !== 4032) return null;
    return { publicKey, secretKey };
  } catch {
    return null;
  }
}

export function getOrCreatePqKeypair(): { publicKey: Uint8Array; secretKey: Uint8Array } {
  const existing = readExistingPqKeypair();
  if (existing) return existing;
  const kp = ml_dsa65.keygen();
  localStorage.setItem(
    PQ_STORAGE_KEY,
    JSON.stringify({
      pk: Buffer.from(kp.publicKey).toString("hex"),
      sk: Buffer.from(kp.secretKey).toString("hex"),
    })
  );
  return kp;
}

export function bytesEqual(a: Uint8Array | null | undefined, b: Uint8Array | null | undefined): boolean {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function signPqVaultAction(
  contractId: string,
  ownerPublicKey: string,
  nonce: bigint,
  actionTag: number,
  targetId: number,
  amountOrShares: bigint,
  secretKey: Uint8Array
): Uint8Array {
  const contractXdr = StellarSdk.Address.fromString(contractId).toScVal().toXDR();
  const ownerXdr = StellarSdk.Address.fromString(ownerPublicKey).toScVal().toXDR();
  const nonceBuf = Buffer.alloc(8);
  nonceBuf.writeBigUInt64BE(nonce);
  const tagBuf = Buffer.from([actionTag]);
  const targetBuf = Buffer.alloc(4);
  targetBuf.writeUInt32BE(targetId >>> 0, 0);

  const amtBuf = Buffer.alloc(16);
  const mask64 = (1n << 64n) - 1n;
  const hi = (amountOrShares >> 64n) & mask64;
  const lo = amountOrShares & mask64;
  amtBuf.writeBigUInt64BE(hi, 0);
  amtBuf.writeBigUInt64BE(lo, 8);

  const msg = Buffer.concat([contractXdr, ownerXdr, nonceBuf, tagBuf, targetBuf, amtBuf]);
  const ctx = Buffer.from("WICKLESS-V1-PQ-VAULT", "utf8");
  return ml_dsa65.sign(msg, secretKey, { context: ctx });
}

export async function readContract<T>(
  contractId: string,
  method: string,
  args: StellarSdk.xdr.ScVal[] = [],
  sourcePublicKey?: string
): Promise<T> {
  const pub =
    sourcePublicKey || "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
  const dummyAccount = new StellarSdk.Account(pub, "0");
  const contract = new StellarSdk.Contract(contractId);
  const tx = new StellarSdk.TransactionBuilder(dummyAccount, {
    fee: "100",
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();

  const sim = await rpcServer.simulateTransaction(tx);
  if (StellarSdk.rpc.Api.isSimulationError(sim)) {
    throw new Error(sim.error);
  }
  if (!sim.result?.retval) {
    throw new Error(`No return value from ${method}`);
  }
  return StellarSdk.scValToNative(sim.result.retval) as T;
}

// --- Direct Reflector SEP-40 Readers (Live On-Chain Prices & Historical Ticks) ---
export function scSep40Other(sym: string): StellarSdk.xdr.ScVal {
  return StellarSdk.xdr.ScVal.scvVec([
    StellarSdk.nativeToScVal("Other", { type: "symbol" }),
    StellarSdk.nativeToScVal(sym, { type: "symbol" }),
  ]);
}

function reflectorContractFor(asset: string, config?: PoolConfig | null): string {
  const meta = getAssetMeta(asset);
  if (meta.source === "fx") {
    return config?.oracles.reflector_fx || REFLECTOR_FX_ID;
  }
  return config?.oracles.reflector_cex || REFLECTOR_CEX_ID;
}

export async function readReflectorLastPrice(
  asset: string,
  config?: PoolConfig | null
): Promise<OracleQuote | null> {
  try {
    const oracleId = reflectorContractFor(asset, config);
    const raw = await readContract<{ price: bigint; timestamp: bigint } | null>(
      oracleId,
      "lastprice",
      [scSep40Other(asset)]
    );
    if (!raw || raw.price <= 0n) return null;
    // Reflector decimals = 14; normalize to 1e7 USD scale
    const priceE7 = raw.price / 10_000_000n;
    return {
      median_price_e7: priceE7,
      spread_bps: 0n,
      sources_used: 1,
      latest_ts: raw.timestamp,
    };
  } catch {
    return null;
  }
}

const historyCache = new Map<string, { fetchedAt: number; points: PricePoint[] }>();

/**
 * Fetch real live on-chain historical price ticks directly from Reflector SEP-40 on Stellar Testnet.
 * - "2H": 1 RPC call `prices(asset, 20)` -> 21 ticks at 5m resolution (1h 40m). NOTE: records <= 20!
 * - "6H": 12 parallel `price(asset, ts)` calls spaced 30m apart.
 * - "24H": 16 parallel `price(asset, ts)` calls spaced 90m apart.
 */
export async function readReflectorHistory(
  asset: string,
  timeframe: "2H" | "6H" | "24H",
  config?: PoolConfig | null
): Promise<PricePoint[]> {
  const cacheKey = `${asset.toUpperCase()}:${timeframe}`;
  const cached = historyCache.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < 60_000) {
    return cached.points;
  }

  const oracleId = reflectorContractFor(asset, config);
  const assetSc = scSep40Other(asset.toUpperCase());
  let points: PricePoint[] = [];

  if (timeframe === "2H") {
    const raw = await readContract<Array<{ price: bigint; timestamp: bigint }> | null>(
      oracleId,
      "prices",
      [assetSc, scU32(20)]
    ).catch(() => null);

    if (Array.isArray(raw) && raw.length > 0) {
      points = raw
        .filter((p) => p && p.price > 0n)
        .map((p) => ({
          priceE7: p.price / 10_000_000n,
          priceUsd: Number(p.price) / 1e14,
          timestamp: Number(p.timestamp),
        }))
        .reverse();
    }
  } else {
    const latest = await readContract<{ price: bigint; timestamp: bigint } | null>(
      oracleId,
      "lastprice",
      [assetSc]
    ).catch(() => null);
    if (latest && latest.price > 0n) {
      const latestTs = Number(latest.timestamp);
      const count = timeframe === "6H" ? 12 : 16;
      const stepSec = timeframe === "6H" ? 1800 : 5400;
      const timestamps = Array.from({ length: count }, (_, idx) => latestTs - (count - 1 - idx) * stepSec);
      const samples = await Promise.all(
        timestamps.map((ts) =>
          readContract<{ price: bigint; timestamp: bigint } | null>(oracleId, "price", [
            assetSc,
            scU64(BigInt(ts)),
          ]).catch(() => null)
        )
      );
      const seenTs = new Set<number>();
      points = samples
        .filter((p): p is { price: bigint; timestamp: bigint } => Boolean(p && p.price > 0n))
        .filter((p) => {
          const t = Number(p.timestamp);
          if (seenTs.has(t)) return false;
          seenTs.add(t);
          return true;
        })
        .map((p) => ({
          priceE7: p.price / 10_000_000n,
          priceUsd: Number(p.price) / 1e14,
          timestamp: Number(p.timestamp),
        }))
        .sort((a, b) => a.timestamp - b.timestamp);
    }
  }

  if (points.length > 0) {
    historyCache.set(cacheKey, { fetchedAt: Date.now(), points });
  }
  return points;
}

/**
 * Read exact user prediction stakes and claimed flags directly from Soroban persistent
 * contract storage (`DataKey::PredictionBet` & `DataKey::PredictionClaimed`) in batched RPC calls.
 */
export async function readUserPredictionPositions(
  contractId: string,
  walletPub: string,
  predictions: PredictionMarket[]
): Promise<Record<number, UserPredictionPosition> | null> {
  const result: Record<number, UserPredictionPosition> = {};
  if (predictions.length === 0) return result;

  const contractAddr = StellarSdk.Address.fromString(contractId).toScAddress();
  const userSc = scAddr(walletPub);

  interface KeyMeta {
    marketId: number;
    kind: "bet" | "claimed";
    outcome?: number;
    key: StellarSdk.xdr.LedgerKey;
  }

  const allMetas: KeyMeta[] = [];
  for (const m of predictions) {
    const id = Number(m.id);
    const count = Number(m.outcome_count);
    result[id] = {
      stakesByOutcome: Array.from({ length: count }, () => 0n),
      totalStake: 0n,
      claimed: false,
    };

    const claimedKey = StellarSdk.xdr.LedgerKey.contractData(
      new StellarSdk.xdr.LedgerKeyContractData({
        contract: contractAddr,
        key: StellarSdk.xdr.ScVal.scvVec([scSym("PredictionClaimed"), scU32(id), userSc]),
        durability: StellarSdk.xdr.ContractDataDurability.persistent,
      })
    );
    allMetas.push({ marketId: id, kind: "claimed", key: claimedKey });

    for (let o = 0; o < count; o++) {
      const betKey = StellarSdk.xdr.LedgerKey.contractData(
        new StellarSdk.xdr.LedgerKeyContractData({
          contract: contractAddr,
          key: StellarSdk.xdr.ScVal.scvVec([scSym("PredictionBet"), scU32(id), userSc, scU32(o)]),
          durability: StellarSdk.xdr.ContractDataDurability.persistent,
        })
      );
      allMetas.push({ marketId: id, kind: "bet", outcome: o, key: betKey });
    }
  }

  try {
    // Batch in chunks of 100 ledger keys (Soroban RPC limit)
    for (let i = 0; i < allMetas.length; i += 100) {
      const chunk = allMetas.slice(i, i + 100);
      const resp = await rpcServer.getLedgerEntries(...chunk.map((c) => c.key));
      for (const entry of resp.entries ?? []) {
        if (!("contractData" in entry.val)) continue;
        const data = entry.val.contractData;
        const keyNative = StellarSdk.scValToNative(data.key) as unknown[];
        const valNative = StellarSdk.scValToNative(data.val);
        if (!Array.isArray(keyNative) || keyNative.length < 3) continue;
        const tag = String(keyNative[0]);
        const marketId = Number(keyNative[1]);
        const pos = result[marketId];
        if (!pos) continue;
        if (tag === "PredictionClaimed") {
          pos.claimed = Boolean(valNative);
        } else if (tag === "PredictionBet" && keyNative.length >= 4) {
          const outcome = Number(keyNative[3]);
          const amt = BigInt(valNative as bigint | number | string);
          if (outcome >= 0 && outcome < pos.stakesByOutcome.length) {
            pos.stakesByOutcome[outcome] = amt;
          }
        }
      }
    }
    for (const pos of Object.values(result)) {
      pos.totalStake = pos.stakesByOutcome.reduce((acc, v) => acc + v, 0n);
    }
    return result;
  } catch {
    // Return null on transient RPC failure so caller preserves last known positions
    return null;
  }
}

function formatXdrResult(r: unknown): string {
  if (!r) return "";
  if (typeof r === "string") return r;
  if (typeof (r as { toXDR?: (enc?: string) => string }).toXDR === "function") {
    try {
      return (r as { toXDR: (enc: string) => string }).toXDR("base64");
    } catch {
      // fall through
    }
  }
  try {
    return JSON.stringify(r);
  } catch {
    return String(r);
  }
}

export async function invokeContract(
  wallet: WalletSession,
  contractId: string,
  method: string,
  args: StellarSdk.xdr.ScVal[] = []
): Promise<{ txHash: string; result: unknown }> {
  const account = await rpcServer.getAccount(wallet.publicKey);
  const contract = new StellarSdk.Contract(contractId);
  const tx = new StellarSdk.TransactionBuilder(account, {
    fee: StellarSdk.BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(60)
    .build();

  const sim = await rpcServer.simulateTransaction(tx);
  if (StellarSdk.rpc.Api.isSimulationError(sim)) {
    throw new Error(sim.error);
  }
  if (StellarSdk.rpc.Api.isSimulationRestore(sim)) {
    throw new Error("Contract ledger entry requires TTL restoration on Testnet before invoking.");
  }

  const prepared = StellarSdk.rpc.assembleTransaction(tx, sim).build();
  let signedXdr: string;

  if (wallet.mode === "demo" && wallet.demoSecret) {
    prepared.sign(StellarSdk.Keypair.fromSecret(wallet.demoSecret));
    signedXdr = prepared.toXDR();
  } else {
    const signed = await Freighter.signTransaction(prepared.toXDR(), {
      networkPassphrase: NETWORK_PASSPHRASE,
      address: wallet.publicKey,
    });
    if (signed.error || !signed.signedTxXdr) {
      throw new Error(
        `Freighter signature rejected: ${extractFreighterError(signed.error, "User declined")}`
      );
    }
    signedXdr = signed.signedTxXdr;
  }

  const finalTx = StellarSdk.TransactionBuilder.fromXDR(signedXdr, NETWORK_PASSPHRASE);
  const sendRes = await rpcServer.sendTransaction(finalTx);
  if (sendRes.status === "ERROR") {
    throw new Error(`Transaction rejected: ${formatXdrResult(sendRes.errorResult)}`);
  }
  if (sendRes.status === "TRY_AGAIN_LATER") {
    throw new Error("TRY_AGAIN_LATER: Stellar Testnet RPC is busy. Please retry.");
  }

  for (let i = 0; i < 24; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const status = await rpcServer.getTransaction(sendRes.hash);
    if (status.status === "SUCCESS") {
      const retval = status.returnValue ? StellarSdk.scValToNative(status.returnValue) : null;
      return { txHash: sendRes.hash, result: retval };
    }
    if (status.status === "FAILED") {
      const diag =
        "resultXdr" in status && status.resultXdr
          ? ` (${formatXdrResult(status.resultXdr).slice(0, 120)})`
          : "";
      throw new Error(`Transaction failed on-chain (hash: ${sendRes.hash})${diag}`);
    }
  }
  throw new Error(`Timed out waiting for tx ${sendRes.hash}`);
}

export function scAddr(addr: string): StellarSdk.xdr.ScVal {
  return StellarSdk.Address.fromString(addr).toScVal();
}

export function scSym(sym: string): StellarSdk.xdr.ScVal {
  return StellarSdk.nativeToScVal(sym, { type: "symbol" });
}

export function scStr(s: string): StellarSdk.xdr.ScVal {
  return StellarSdk.nativeToScVal(s, { type: "string" });
}

export function scI128(n: bigint): StellarSdk.xdr.ScVal {
  return StellarSdk.nativeToScVal(n, { type: "i128" });
}

export function scVecI128(values: bigint[]): StellarSdk.xdr.ScVal {
  return StellarSdk.xdr.ScVal.scvVec(values.map((v) => scI128(v)));
}

export function scU32(n: number): StellarSdk.xdr.ScVal {
  return StellarSdk.nativeToScVal(n, { type: "u32" });
}

export function scU64(n: bigint): StellarSdk.xdr.ScVal {
  return StellarSdk.nativeToScVal(n, { type: "u64" });
}

export function scBytes(b: Uint8Array): StellarSdk.xdr.ScVal {
  return StellarSdk.nativeToScVal(Buffer.from(b), { type: "bytes" });
}

export function scOptBytes(b: Uint8Array | null): StellarSdk.xdr.ScVal {
  if (!b) return StellarSdk.xdr.ScVal.scvVoid();
  return scBytes(b);
}
