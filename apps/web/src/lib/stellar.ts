import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import * as Freighter from "@stellar/freighter-api";
import * as StellarSdk from "@stellar/stellar-sdk";

export const TESTNET_RPC_URL = "https://soroban-testnet.stellar.org";
export const NETWORK_PASSPHRASE = StellarSdk.Networks.TESTNET;
export const EXPLORER_TX_BASE = "https://stellar.expert/explorer/testnet/tx/";
export const EXPLORER_CONTRACT_BASE = "https://stellar.expert/explorer/testnet/contract/";

export const rpcServer = new StellarSdk.rpc.Server(TESTNET_RPC_URL);

export interface OracleQuote {
  median_price_e7: bigint;
  spread_bps: bigint;
  sources_used: number;
  latest_ts: bigint;
}

export interface PoolState {
  lp_xlm: bigint;
  lp_total_shares: bigint;
  fee_reserve_xlm: bigint;
  ema_depth_xlm: bigint;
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
  winning_outcome: number;
  resolved_price_e7: bigint;
  proposal_active: boolean;
  proposed_outcome: number;
  proposer: string;
  proposer_bond: bigint;
  proposal_ts: bigint;
  disputed: boolean;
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

export function formatXlm(stroops: bigint, decimals = 2): string {
  const neg = stroops < 0n;
  const abs = neg ? -stroops : stroops;
  const whole = abs / 10_000_000n;
  const frac = (abs % 10_000_000n).toString().padStart(7, "0").slice(0, decimals);
  return `${neg ? "-" : ""}${whole.toLocaleString()}.${frac}`;
}

export function formatUsdE7(priceE7: bigint, decimals = 2): string {
  const whole = priceE7 / 10_000_000n;
  const frac = (priceE7 % 10_000_000n).toString().padStart(7, "0").slice(0, decimals);
  return `$${whole.toLocaleString()}.${frac}`;
}

export function xlmToStroops(xlm: number): bigint {
  return BigInt(Math.round(xlm * 10_000_000));
}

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

  // Ensure account exists & funded on Testnet via Friendbot
  try {
    await rpcServer.getAccount(kp.publicKey());
  } catch {
    const res = await fetch(`https://friendbot.stellar.org?addr=${encodeURIComponent(kp.publicKey())}`);
    if (!res.ok) {
      const txt = await res.text();
      if (!txt.includes("createAccountAlreadyExist")) {
        throw new Error(`Friendbot funding failed: ${txt.slice(0, 120)}`);
      }
    }
  }

  return { mode: "demo", publicKey: kp.publicKey(), demoSecret: kp.secret() };
}

export async function connectFreighterWallet(): Promise<WalletSession> {
  const conn = await Freighter.isConnected();
  if (!conn.isConnected) {
    throw new Error("Freighter extension not detected. Use Demo Sponsor mode for 1-click Testnet testing.");
  }
  const access = await Freighter.requestAccess();
  if (access.error || !access.address) {
    throw new Error(access.error || "Freighter access denied");
  }
  return { mode: "freighter", publicKey: access.address };
}

export function getOrCreatePqKeypair(): { publicKey: Uint8Array; secretKey: Uint8Array } {
  const saved = localStorage.getItem(PQ_STORAGE_KEY);
  if (saved) {
    try {
      const parsed = JSON.parse(saved) as { pk: string; sk: string };
      return {
        publicKey: Uint8Array.from(Buffer.from(parsed.pk, "hex")),
        secretKey: Uint8Array.from(Buffer.from(parsed.sk, "hex")),
      };
    } catch {
      // regenerate below
    }
  }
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

export function signPqVaultAction(
  contractId: string,
  ownerPublicKey: string,
  nonce: bigint,
  actionTag: number,
  amountOrShares: bigint,
  secretKey: Uint8Array
): Uint8Array {
  const contractXdr = StellarSdk.Address.fromString(contractId).toScVal().toXDR();
  const ownerXdr = StellarSdk.Address.fromString(ownerPublicKey).toScVal().toXDR();
  const nonceBuf = Buffer.alloc(8);
  nonceBuf.writeBigUInt64BE(nonce);
  const tagBuf = Buffer.from([actionTag]);

  // 128-bit signed big-endian two's complement
  const amtBuf = Buffer.alloc(16);
  const mask64 = (1n << 64n) - 1n;
  const hi = (amountOrShares >> 64n) & mask64;
  const lo = amountOrShares & mask64;
  amtBuf.writeBigUInt64BE(hi, 0);
  amtBuf.writeBigUInt64BE(lo, 8);

  const msg = Buffer.concat([contractXdr, ownerXdr, nonceBuf, tagBuf, amtBuf]);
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

  const prepared = StellarSdk.rpc.assembleTransaction(tx, sim).build();
  let signedXdr: string;

  if (wallet.mode === "demo" && wallet.demoSecret) {
    prepared.sign(StellarSdk.Keypair.fromSecret(wallet.demoSecret));
    signedXdr = prepared.toXDR();
  } else {
    const signed = await Freighter.signTransaction(prepared.toXDR(), {
      networkPassphrase: NETWORK_PASSPHRASE,
    });
    if (signed.error || !signed.signedTxXdr) {
      throw new Error(signed.error || "Freighter signature rejected");
    }
    signedXdr = signed.signedTxXdr;
  }

  const finalTx = StellarSdk.TransactionBuilder.fromXDR(signedXdr, NETWORK_PASSPHRASE);
  const sendRes = await rpcServer.sendTransaction(finalTx);
  if (sendRes.status === "ERROR") {
    throw new Error(`Transaction rejected: ${JSON.stringify(sendRes.errorResult)}`);
  }

  // Poll getTransaction for finality (~5s)
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    const status = await rpcServer.getTransaction(sendRes.hash);
    if (status.status === "SUCCESS") {
      const retval = status.returnValue ? StellarSdk.scValToNative(status.returnValue) : null;
      return { txHash: sendRes.hash, result: retval };
    }
    if (status.status === "FAILED") {
      throw new Error(`Transaction failed on-chain (hash: ${sendRes.hash})`);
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
