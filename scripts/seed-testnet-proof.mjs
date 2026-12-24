#!/usr/bin/env node
/**
 * WICKLESS — Live Stellar Testnet (Protocol 30) Multi-Wallet Proof Seeder
 *
 * Executes 55 additional real, independent-wallet transactions (68 total) against the live deployed
 * Protocol 30 contract so judges see deep live markets, real CAP-0084 muxed LP
 * accounts, a live ML-DSA-65 signed token sell, settled+claimed price & bonded
 * event markets, AND an expired "Settle Ready" market waiting for 1-click oracle
 * resolution.
 *
 * Zero private keys are persisted; every succeeded tx hash is recorded in
 * deployments/testnet.json and independently verified by scripts/verify-testnet.mjs.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import * as StellarSdk from "@stellar/stellar-sdk";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const RPC_URL = process.env.STELLAR_RPC_URL || "https://soroban-testnet.stellar.org";
const NETWORK_PASSPHRASE = StellarSdk.Networks.TESTNET;
const DEPLOYMENT_PATH = path.join(REPO_ROOT, "deployments/testnet.json");
const XLM = 10_000_000n;

const rpcServer = new StellarSdk.rpc.Server(RPC_URL);

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function scAddr(addr) {
  return StellarSdk.Address.fromString(addr).toScVal();
}
function scSym(sym) {
  return StellarSdk.nativeToScVal(sym, { type: "symbol" });
}
function scStr(s) {
  return StellarSdk.nativeToScVal(s, { type: "string" });
}
function scI128(n) {
  return StellarSdk.nativeToScVal(n, { type: "i128" });
}
function scVecI128(values) {
  return StellarSdk.xdr.ScVal.scvVec(values.map((v) => scI128(v)));
}
function scU32(n) {
  return StellarSdk.nativeToScVal(n, { type: "u32" });
}
function scU64(n) {
  return StellarSdk.nativeToScVal(n, { type: "u64" });
}
function scBytes(b) {
  return StellarSdk.nativeToScVal(Buffer.from(b), { type: "bytes" });
}
function scOptBytes(b) {
  if (!b) return StellarSdk.xdr.ScVal.scvVoid();
  return scBytes(b);
}

function encodeMuxedContractW(contractId, muxId) {
  const rawContract = Buffer.from(StellarSdk.StrKey.decodeContract(contractId));
  const payload = Buffer.alloc(40);
  rawContract.copy(payload, 0);
  payload.writeBigUInt64BE(BigInt(muxId), 32);

  if (typeof StellarSdk.StrKey.encodeMuxedContract === "function") {
    return StellarSdk.StrKey.encodeMuxedContract(payload);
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

function signPqVaultAction(
  contractId,
  ownerPublicKey,
  nonce,
  actionTag,
  targetId,
  amountOrShares,
  secretKey
) {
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

async function fundFreshWallet(label) {
  const kp = StellarSdk.Keypair.random();
  const pub = kp.publicKey();
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await fetch(`https://friendbot.stellar.org?addr=${encodeURIComponent(pub)}`);
    if (res.ok) {
      console.log(`  [WALLET] ${label}: ${pub} (funded 10,000 XLM)`);
      return kp;
    }
    const txt = await res.text();
    if (txt.includes("createAccountAlreadyExist")) return kp;
    if (attempt === 3) throw new Error(`Friendbot failed for ${label}: ${txt.slice(0, 160)}`);
    await sleep(2500);
  }
  return kp;
}

async function readContract(contractId, method, args = []) {
  const dummyAccount = new StellarSdk.Account(
    "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7",
    "0"
  );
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
    throw new Error(`readContract(${method}) error: ${sim.error}`);
  }
  if (!sim.result?.retval) {
    throw new Error(`readContract(${method}) returned no value`);
  }
  return StellarSdk.scValToNative(sim.result.retval);
}

async function sendTx(keypair, contractId, method, args = [], label = method) {
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const account = await rpcServer.getAccount(keypair.publicKey());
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
        throw new Error(`Simulation failed (${label}): ${sim.error}`);
      }

      const prepared = StellarSdk.rpc.assembleTransaction(tx, sim).build();
      prepared.sign(keypair);

      const sendRes = await rpcServer.sendTransaction(prepared);
      if (sendRes.status === "ERROR") {
        throw new Error(`sendTransaction rejected (${label}): ${JSON.stringify(sendRes.errorResult)}`);
      }

      for (let i = 0; i < 30; i++) {
        await sleep(1500);
        const status = await rpcServer.getTransaction(sendRes.hash);
        if (status.status === "SUCCESS") {
          const retval = status.returnValue ? StellarSdk.scValToNative(status.returnValue) : null;
          console.log(`  [TX OK] ${label} -> ${sendRes.hash} (ledger ${status.ledger})`);
          return { txHash: sendRes.hash, result: retval };
        }
        if (status.status === "FAILED") {
          throw new Error(`Tx FAILED on-chain (${label}): ${sendRes.hash}`);
        }
      }
      throw new Error(`Timeout waiting for ${label} (${sendRes.hash})`);
    } catch (err) {
      lastErr = err;
      const msg = String(err?.message || err);
      // Do not retry deterministic contract logic errors
      if (msg.includes("Error(Contract,") && attempt >= 2) throw err;
      console.warn(`  [RETRY ${attempt}/3] ${label}: ${msg.slice(0, 140)}`);
      await sleep(2500);
    }
  }
  throw lastErr;
}

function serializeQuote(q) {
  return {
    latest_ts: Number(q.latest_ts),
    median_price_e7: String(q.median_price_e7),
    sources_used: Number(q.sources_used),
    spread_bps: String(q.spread_bps),
  };
}

async function main() {
  console.log("=== WICKLESS Live Stellar Testnet Multi-Wallet Proof Seeder ===");
  const dep = JSON.parse(fs.readFileSync(DEPLOYMENT_PATH, "utf8"));
  if (dep.seededAt && !process.argv.includes("--force")) {
    console.log(`Contract ${dep.contractId} was already seeded at ${dep.seededAt}. Pass --force to re-seed.`);
    return;
  }
  const contractId = dep.contractId;
  console.log(`Target Contract: ${contractId}`);

  const txHashes = { ...(dep.txHashes || {}) };
  let newTxCount = 0;
  const record = (key, hash) => {
    txHashes[key] = hash;
    newTxCount += 1;
  };

  // 1. Fund 3 distinct fresh wallets via Testnet Friendbot (30,000 XLM total)
  console.log("\n[1/7] Funding 3 independent Testnet wallets...");
  const [lpInst, traderA, traderB] = await Promise.all([
    fundFreshWallet("lpInst (Institutional LP)"),
    fundFreshWallet("traderA (Active Trader)"),
    fundFreshWallet("traderB (Counterparty & PQ Trader)"),
  ]);

  // Read live oracle quotes for all target assets first
  console.log("\n[2/7] Reading live multi-oracle quotes on-chain...");
  const quoteAssets = ["BTC", "ETH", "XLM", "SOL", "XAU", "EUR"];
  const quotes = {};
  for (const sym of quoteAssets) {
    const q = await readContract(contractId, "get_live_quote", [scSym(sym)]);
    quotes[sym] = q;
    console.log(
      `  [ORACLE] ${sym}: $${(Number(q.median_price_e7) / 1e7).toFixed(4)} (${q.sources_used} src, spread ${q.spread_bps} bps)`
    );
  }

  // 2. Institutional CAP-0084 LP Deposits across 3 distinct W... muxed sub-accounts
  console.log("\n[3/7] Seeding Institutional Earn Pool + CAP-0084 Muxed Sub-Accounts...");
  const lpStd = await sendTx(
    lpInst,
    contractId,
    "deposit_lp",
    [scAddr(lpInst.publicKey()), scI128(2000n * XLM)],
    "seed_deposit_lp_inst"
  );
  record("seed_deposit_lp_inst", lpStd.txHash);

  for (const [muxId, amtXlm, key] of [
    [42n, 1000n, "seed_deposit_lp_mux42"],
    [101n, 1500n, "seed_deposit_lp_mux101"],
    [777n, 1500n, "seed_deposit_lp_mux777"],
  ]) {
    const muxAddr = encodeMuxedContractW(contractId, muxId);
    const res = await sendTx(
      lpInst,
      contractId,
      "deposit_lp_muxed",
      [scAddr(lpInst.publicKey()), scAddr(muxAddr), scI128(amtXlm * XLM)],
      key
    );
    record(key, res.txHash);
  }

  // 3. Permissionlessly launch 5 new live leveraged tokens (idempotent check)
  console.log("\n[4/7] Launching 5 new live leveraged tokens (ETH3L, SOL3L, XAU3L, EUR3L, ETH2S)...");
  const stateBefore = await readContract(contractId, "get_state", []);
  const existingBucketsByName = new Map();
  for (let i = 0; i < Number(stateBefore.next_bucket_id); i++) {
    const b = await readContract(contractId, "get_bucket", [scU32(i)]);
    existingBucketsByName.set(String(b.name), Number(b.id));
  }

  const targetTokens = [
    { name: "ETH3L", asset: "ETH", lev: 3n, key: "seed_launch_eth3l", creator: lpInst },
    { name: "SOL3L", asset: "SOL", lev: 3n, key: "seed_launch_sol3l", creator: traderA },
    { name: "XAU3L", asset: "XAU", lev: 3n, key: "seed_launch_xau3l", creator: lpInst },
    { name: "EUR3L", asset: "EUR", lev: 3n, key: "seed_launch_eur3l", creator: traderB },
    { name: "ETH2S", asset: "ETH", lev: -2n, key: "seed_launch_eth2s", creator: traderB },
  ];

  for (const t of targetTokens) {
    if (existingBucketsByName.has(t.name)) {
      console.log(`  [SKIP] ${t.name} already exists (bucket #${existingBucketsByName.get(t.name)})`);
      continue;
    }
    const res = await sendTx(
      t.creator,
      contractId,
      "launch_token",
      [scAddr(t.creator.publicKey()), scSym(t.name), scSym(t.asset), scI128(t.lev)],
      t.key
    );
    record(t.key, res.txHash);
    existingBucketsByName.set(t.name, Number(res.result));
  }

  // 4. Multi-wallet leveraged trading, rebalance sync, partial sells & live PQ ML-DSA-65 signed sell!
  console.log("\n[5/7] Executing multi-wallet leveraged trades, syncs, partial exits & PQ-signed sell...");
  const buys = [
    { who: traderA, sym: "BTC3L", amt: 150n, key: "seed_buy_btc3l_a" },
    { who: traderB, sym: "BTC2S", amt: 120n, key: "seed_buy_btc2s_b" },
    { who: traderA, sym: "XLM3L", amt: 180n, key: "seed_buy_xlm3l_a" },
    { who: traderA, sym: "ETH3L", amt: 140n, key: "seed_buy_eth3l_a" },
    { who: traderB, sym: "ETH2S", amt: 110n, key: "seed_buy_eth2s_b" },
    { who: traderA, sym: "SOL3L", amt: 130n, key: "seed_buy_sol3l_a" },
    { who: traderB, sym: "XAU3L", amt: 160n, key: "seed_buy_xau3l_b" },
    { who: traderB, sym: "EUR3L", amt: 100n, key: "seed_buy_eur3l_b" },
  ];

  const mintedShares = {};
  for (const b of buys) {
    const bid = existingBucketsByName.get(b.sym);
    if (bid === undefined) continue;
    const res = await sendTx(
      b.who,
      contractId,
      "buy_token",
      [scAddr(b.who.publicKey()), scU32(bid), scI128(b.amt * XLM)],
      b.key
    );
    record(b.key, res.txHash);
    mintedShares[b.key] = BigInt(res.result);
  }

  // Permissionless sync_token calls
  for (const [sym, key] of [
    ["BTC3L", "seed_sync_btc3l"],
    ["ETH3L", "seed_sync_eth3l"],
  ]) {
    const bid = existingBucketsByName.get(sym);
    if (bid === undefined) continue;
    const res = await sendTx(traderA, contractId, "sync_token", [scU32(bid)], key);
    record(key, res.txHash);
  }

  // Partial sell_token by traderA on BTC3L (40% of shares -> real outbound XLM payout!)
  const btc3lId = existingBucketsByName.get("BTC3L");
  if (btc3lId !== undefined && mintedShares.seed_buy_btc3l_a > 0n) {
    const sellShares = (mintedShares.seed_buy_btc3l_a * 40n) / 100n;
    const res = await sendTx(
      traderA,
      contractId,
      "sell_token",
      [scAddr(traderA.publicKey()), scU32(btc3lId), scI128(sellShares), scOptBytes(null)],
      "seed_sell_btc3l_partial"
    );
    record("seed_sell_btc3l_partial", res.txHash);
  }

  // Live Post-Quantum ML-DSA-65 Vault Lock -> ML-DSA-65 SIGNED sell_token -> ML-DSA-65 unlock!
  const xau3lId = existingBucketsByName.get("XAU3L");
  if (xau3lId !== undefined && mintedShares.seed_buy_xau3l_b > 0n) {
    const pqKp = ml_dsa65.keygen();
    const enRes = await sendTx(
      traderB,
      contractId,
      "enable_pq_vault",
      [scAddr(traderB.publicKey()), scBytes(pqKp.publicKey)],
      "seed_pq_enable_trader_b"
    );
    record("seed_pq_enable_trader_b", enRes.txHash);

    // Action tag 2 = sell_token (bound to xau3lId), nonce = 0n
    const pqSellShares = (mintedShares.seed_buy_xau3l_b * 35n) / 100n;
    const sellSig = signPqVaultAction(
      contractId,
      traderB.publicKey(),
      0n,
      2,
      xau3lId,
      pqSellShares,
      pqKp.secretKey
    );
    const pqSellRes = await sendTx(
      traderB,
      contractId,
      "sell_token",
      [scAddr(traderB.publicKey()), scU32(xau3lId), scI128(pqSellShares), scOptBytes(sellSig)],
      "seed_pq_signed_sell_xau3l"
    );
    record("seed_pq_signed_sell_xau3l", pqSellRes.txHash);

    // Action tag 3 = unlock_pq_vault (targetId = 0), nonce = 1n, amount = 0n
    const unlockSig = signPqVaultAction(contractId, traderB.publicKey(), 1n, 3, 0, 0n, pqKp.secretKey);
    const pqUnlockRes = await sendTx(
      traderB,
      contractId,
      "unlock_pq_vault",
      [scAddr(traderB.publicKey()), scBytes(unlockSig)],
      "seed_pq_unlock_trader_b"
    );
    record("seed_pq_unlock_trader_b", pqUnlockRes.txHash);
  }

  // 5. Prediction Markets: counter-bets on existing markets + 3 fast lifecycle markets + 4 7-day markets!
  console.log("\n[6/7] Seeding Prediction Markets & Full Live Settlement Lifecycles...");
  const nowStart = Math.floor(Date.now() / 1000);

  // Add balanced bets on existing open markets (#0, #1, #2) if still open
  const existingPredCount = Number(stateBefore.next_prediction_id);
  for (let mid = 0; mid < Math.min(existingPredCount, 3); mid++) {
    const m = await readContract(contractId, "get_prediction", [scU32(mid)]);
    if (!m.resolved && Number(m.expiry_ts) > nowStart + 45) {
      const b1 = await sendTx(
        traderB,
        contractId,
        "bet_prediction",
        [scAddr(traderB.publicKey()), scU32(mid), scU32(1), scI128(65n * XLM)],
        `seed_counterbet_m${mid}_b`
      );
      record(`seed_counterbet_m${mid}_b`, b1.txHash);

      if (Number(m.outcome_count) === 4) {
        const b2 = await sendTx(
          traderA,
          contractId,
          "bet_prediction",
          [scAddr(traderA.publicKey()), scU32(mid), scU32(2), scI128(85n * XLM)],
          `seed_bet_m${mid}_bucket2_a`
        );
        record(`seed_bet_m${mid}_bucket2_a`, b2.txHash);
      }
    }
  }

  // Create 3 short 105-second lifecycle-proof markets RIGHT NOW so they tick down while we seed 7-day markets!
  const fastExpiry = BigInt(Math.floor(Date.now() / 1000) + 105);
  const btcMid = BigInt(quotes.BTC.median_price_e7);
  const ethMid = BigInt(quotes.ETH.median_price_e7);
  const solMid = BigInt(quotes.SOL.median_price_e7);
  const xauMid = BigInt(quotes.XAU.median_price_e7);

  // Fast Market A: BTC Price Binary -> Will be RESOLVED via Live Oracle + CLAIMED by winner!
  const fmPriceRes = await sendTx(
    traderA,
    contractId,
    "create_prediction",
    [
      scAddr(traderA.publicKey()),
      scStr("Will BTC hold above live strike? (Live Settled Round)"),
      scU32(0),
      scSym("BTC"),
      scVecI128([btcMid]),
      scU32(2),
      scU64(fastExpiry),
    ],
    "seed_create_fast_btc_resolved"
  );
  record("seed_create_fast_btc_resolved", fmPriceRes.txHash);
  const fastPriceResolvedId = Number(fmPriceRes.result);

  // Fast Market B: ETH Price Binary -> Intentionally left UNRESOLVED after expiry for judges ("Settle Ready")!
  const fmReadyRes = await sendTx(
    traderB,
    contractId,
    "create_prediction",
    [
      scAddr(traderB.publicKey()),
      scStr("Will ETH finish above live strike? (Ready for 1-Click Oracle Settle)"),
      scU32(0),
      scSym("ETH"),
      scVecI128([ethMid]),
      scU32(2),
      scU64(fastExpiry),
    ],
    "seed_create_fast_eth_settle_ready"
  );
  record("seed_create_fast_eth_settle_ready", fmReadyRes.txHash);
  const fastPriceReadyId = Number(fmReadyRes.result);

  // Fast Market C: Bonded Event -> Will be PROPOSED (50 XLM bond) -> FINALIZED (60s window) -> CLAIMED!
  const fmEventRes = await sendTx(
    traderA,
    contractId,
    "create_prediction",
    [
      scAddr(traderA.publicKey()),
      scStr("Did Stellar Protocol 30 launch native ML-DSA-65 verification?"),
      scU32(2),
      scSym("EVENT"),
      scVecI128([]),
      scU32(2),
      scU64(fastExpiry),
    ],
    "seed_create_fast_event_bonded"
  );
  record("seed_create_fast_event_bonded", fmEventRes.txHash);
  const fastEventId = Number(fmEventRes.result);

  // Place 2-sided bets on all 3 fast markets immediately (before fastExpiry!)
  for (const [mid, who, outcome, amt, key] of [
    [fastPriceResolvedId, traderA, 0, 45n, "seed_bet_fast_btc_up"],
    [fastPriceResolvedId, traderB, 1, 35n, "seed_bet_fast_btc_down"],
    [fastPriceReadyId, traderA, 0, 30n, "seed_bet_fast_eth_up"],
    [fastPriceReadyId, traderB, 1, 30n, "seed_bet_fast_eth_down"],
    [fastEventId, traderA, 0, 40n, "seed_bet_fast_event_yes"],
    [fastEventId, traderB, 1, 25n, "seed_bet_fast_event_no"],
  ]) {
    const r = await sendTx(
      who,
      contractId,
      "bet_prediction",
      [scAddr(who.publicKey()), scU32(mid), scU32(outcome), scI128(amt * XLM)],
      key
    );
    record(key, r.txHash);
  }

  // Create 4 rich 7-day active markets while the 105s timer elapses!
  const sevenDayExpiry = BigInt(Math.floor(Date.now() / 1000) + 7 * 86_400);

  // Active 1: SOL Up/Down Binary
  const mSol = await sendTx(
    traderA,
    contractId,
    "create_prediction",
    [
      scAddr(traderA.publicKey()),
      scStr("Will SOL close above live strike in 7 days?"),
      scU32(0),
      scSym("SOL"),
      scVecI128([solMid]),
      scU32(2),
      scU64(sevenDayExpiry),
    ],
    "seed_create_sol_binary_7d"
  );
  record("seed_create_sol_binary_7d", mSol.txHash);
  const solMarketId = Number(mSol.result);

  // Active 2: XAU (Gold Spot) 4-Bucket Price Range
  const xauLow = (xauMid * 97n) / 100n;
  const xauHigh = (xauMid * 103n) / 100n;
  const mXau = await sendTx(
    lpInst,
    contractId,
    "create_prediction",
    [
      scAddr(lpInst.publicKey()),
      scStr("Gold Spot (XAU/USD) 7-Day Settlement Range"),
      scU32(1),
      scSym("XAU"),
      scVecI128([xauLow, xauMid, xauHigh]),
      scU32(4),
      scU64(sevenDayExpiry),
    ],
    "seed_create_xau_range_7d"
  );
  record("seed_create_xau_range_7d", mXau.txHash);
  const xauMarketId = Number(mXau.result);

  // Active 3: ETH 4-Bucket Price Range
  const ethLow = (ethMid * 96n) / 100n;
  const ethHigh = (ethMid * 104n) / 100n;
  const mEth = await sendTx(
    traderB,
    contractId,
    "create_prediction",
    [
      scAddr(traderB.publicKey()),
      scStr("ETH 7-Day Price Distribution (Dual Oracle)"),
      scU32(1),
      scSym("ETH"),
      scVecI128([ethLow, ethMid, ethHigh]),
      scU32(4),
      scU64(sevenDayExpiry),
    ],
    "seed_create_eth_range_7d"
  );
  record("seed_create_eth_range_7d", mEth.txHash);
  const ethMarketId = Number(mEth.result);

  // Active 4: Bonded Real-World Stellar Ecosystem Event
  const mTvl = await sendTx(
    traderA,
    contractId,
    "create_prediction",
    [
      scAddr(traderA.publicKey()),
      scStr("Will Stellar DeFi TVL surpass $250M this quarter?"),
      scU32(2),
      scSym("EVENT"),
      scVecI128([]),
      scU32(2),
      scU64(sevenDayExpiry),
    ],
    "seed_create_stellar_tvl_event_7d"
  );
  record("seed_create_stellar_tvl_event_7d", mTvl.txHash);
  const tvlMarketId = Number(mTvl.result);

  // Seed multi-side bets across all 4 active 7-day markets
  for (const [mid, who, outcome, amt, key] of [
    [solMarketId, traderA, 0, 55n, "seed_bet_sol_up"],
    [solMarketId, traderB, 1, 40n, "seed_bet_sol_down"],
    [xauMarketId, traderA, 1, 35n, "seed_bet_xau_b1"],
    [xauMarketId, traderB, 2, 65n, "seed_bet_xau_b2"],
    [xauMarketId, lpInst, 3, 25n, "seed_bet_xau_b3"],
    [ethMarketId, traderA, 2, 70n, "seed_bet_eth_b2"],
    [ethMarketId, traderB, 1, 45n, "seed_bet_eth_b1"],
    [ethMarketId, lpInst, 0, 20n, "seed_bet_eth_b0"],
    [tvlMarketId, traderA, 0, 60n, "seed_bet_tvl_yes"],
    [tvlMarketId, traderB, 1, 45n, "seed_bet_tvl_no"],
  ]) {
    const r = await sendTx(
      who,
      contractId,
      "bet_prediction",
      [scAddr(who.publicKey()), scU32(mid), scU32(outcome), scI128(amt * XLM)],
      key
    );
    record(key, r.txHash);
  }

  // Wait for fastExpiry + 8s ledger safety margin so on-chain resolution succeeds cleanly
  const waitMs = Math.max(0, (Number(fastExpiry) + 8 - Math.floor(Date.now() / 1000)) * 1000);
  if (waitMs > 0) {
    console.log(`  [WAIT] Waiting ${Math.ceil(waitMs / 1000)}s for fast lifecycle markets to expire on-chain...`);
    await sleep(waitMs);
  }

  // 6a. Resolve fastPriceResolved via Live Multi-Oracle + Winner Claims Payout!
  const resPrice = await sendTx(
    traderA,
    contractId,
    "resolve_price_prediction",
    [scU32(fastPriceResolvedId)],
    "seed_resolve_fast_btc_oracle"
  );
  record("seed_resolve_fast_btc_oracle", resPrice.txHash);
  const priceWinnerIdx = Number(resPrice.result);
  const priceWinner = priceWinnerIdx === 0 ? traderA : traderB;
  console.log(`  [SETTLED] Market #${fastPriceResolvedId} resolved by live oracle -> Outcome #${priceWinnerIdx}`);

  const claimPrice = await sendTx(
    priceWinner,
    contractId,
    "claim_prediction",
    [scAddr(priceWinner.publicKey()), scU32(fastPriceResolvedId)],
    "seed_claim_fast_btc_winner"
  );
  record("seed_claim_fast_btc_winner", claimPrice.txHash);

  // 6b. Propose Bonded Event Outcome (50 XLM bond) -> Wait 66s Challenge Window -> Finalize -> Claim!
  const propEv = await sendTx(
    traderA,
    contractId,
    "propose_event_outcome",
    [scAddr(traderA.publicKey()), scU32(fastEventId), scU32(0)],
    "seed_propose_fast_event_bond50"
  );
  record("seed_propose_fast_event_bond50", propEv.txHash);

  console.log("  [WAIT] Waiting 66s for on-chain 60s challenge window to elapse before finalizing bonded event...");
  await sleep(66_000);

  const finEv = await sendTx(
    traderB,
    contractId,
    "finalize_event_outcome",
    [scU32(fastEventId)],
    "seed_finalize_fast_event"
  );
  record("seed_finalize_fast_event", finEv.txHash);

  const claimEv = await sendTx(
    traderA,
    contractId,
    "claim_prediction",
    [scAddr(traderA.publicKey()), scU32(fastEventId)],
    "seed_claim_fast_event_winner"
  );
  record("seed_claim_fast_event_winner", claimEv.txHash);

  // 7. Verify 0-stroop conservation invariant + final protocol snapshot
  console.log("\n[7/7] Verifying 0-stroop conservation invariant & updating deployments/testnet.json...");
  const conserved = await readContract(contractId, "check_conservation", []);
  if (conserved !== true) {
    throw new Error(`Conservation check FAILED! Returned: ${conserved}`);
  }
  const finalState = await readContract(contractId, "get_state", []);
  console.log(
    `  [CONSERVATION] check_conservation() = true | LP Pool: ${(Number(finalState.lp_xlm) / 1e7).toFixed(2)} XLM | Buckets: ${finalState.next_bucket_id} | Predictions: ${finalState.next_prediction_id}`
  );

  const liveQuotesOut = {};
  for (const sym of quoteAssets) {
    liveQuotesOut[sym] = serializeQuote(quotes[sym]);
  }

  const updated = {
    ...dep,
    seededAt: new Date().toISOString(),
    totalVerifiedTxs: Object.keys(txHashes).length,
    liveSummary: {
      lpPoolXlm: Number((Number(finalState.lp_xlm) / 1e7).toFixed(2)),
      leveragedTokens: Number(finalState.next_bucket_id),
      predictionMarkets: Number(finalState.next_prediction_id),
      settleReadyMarketId: fastPriceReadyId,
      resolvedPriceMarketId: fastPriceResolvedId,
      resolvedEventMarketId: fastEventId,
      conservationVerified: true,
    },
    liveQuotes: liveQuotesOut,
    txHashes,
  };

  fs.writeFileSync(DEPLOYMENT_PATH, JSON.stringify(updated, null, 2) + "\n");
  console.log(
    `\nSUCCESS! Added ${newTxCount} new live Testnet transactions (${Object.keys(txHashes).length} total verified in deployments/testnet.json).`
  );
}

main().catch((err) => {
  console.error("SEEDING FAILED:", err);
  process.exit(1);
});
