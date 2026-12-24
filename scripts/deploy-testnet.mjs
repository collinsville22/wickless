#!/usr/bin/env node
/**
 * WICKLESS — Live Stellar Testnet (Protocol 30) Deployment & End-to-End Verification Script
 * Runs inside GitHub Codespaces (zero local PC builds).
 */
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import * as StellarSdk from "@stellar/stellar-sdk";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const OPT_WASM_PATH = path.join(ROOT, "target/wasm32v1-none/release/wickless_pool.optimized.wasm");
const RAW_WASM_PATH = path.join(ROOT, "target/wasm32v1-none/release/wickless_pool.wasm");
const WASM_PATH = fs.existsSync(OPT_WASM_PATH) ? OPT_WASM_PATH : RAW_WASM_PATH;
const DEPLOYMENT_OUT = path.join(ROOT, "deployments/testnet.json");

const ORACLES = {
  reflector_cex: "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63",
  reflector_pulse: "CAVLP5DH2GJPZMVO7IJY4CVOD5MWEFTJFVPD2YY2FQXOQHRGHK4D6HLP",
  reflector_fx: "CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W",
  redstone_btc: "CA4ANRUJLWRNEY6JT46LP2O7YM2R7HJWYWWIQUPW3WQEYXTV7GHIPC3L",
  redstone_eth: "CBCT7A5D5SBYUNXYD223N7ODZGENYJPEK32XNVWM3DJ4YFIWQGZUHWIM",
  use_live_oracles: true,
};

function runStellar(args) {
  const out = execFileSync("stellar", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return out.trim();
}

function invokeContract(contractId, source, fnName, extraArgs = [], send = true) {
  const args = [
    "contract",
    "invoke",
    "--id",
    contractId,
    "--source",
    source,
    "--network",
    "testnet",
  ];
  if (send) args.push("--send=yes");
  args.push("--", fnName, ...extraArgs);
  const res = execFileSync("stellar", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return res.trim();
}

function invokeAndExtractHash(contractId, source, fnName, extraArgs = []) {
  const args = [
    "contract",
    "invoke",
    "--id",
    contractId,
    "--source",
    source,
    "--network",
    "testnet",
    "--send=yes",
    "--",
    fnName,
    ...extraArgs,
  ];
  // Run via spawnSync so we capture both stdout (return value) and stderr (tx hash log)
  const proc = execFileSync("bash", [
    "-lc",
    `stellar ${args.map((a) => `'${String(a).replace(/'/g, "'\\''")}'`).join(" ")} 2>&1`,
  ], { encoding: "utf8" });
  const hashMatch = proc.match(/\b([0-9a-f]{64})\b/i);
  const lines = proc.trim().split("\n");
  const lastLine = lines[lines.length - 1];
  return { raw: proc, result: lastLine, txHash: hashMatch ? hashMatch[1] : null };
}

function hexOf(u8) {
  return Buffer.from(u8).toString("hex");
}

function encodeMuxedContractW(contractId, muxIdBigInt) {
  if (typeof StellarSdk.StrKey.encodeMuxedContract === "function") {
    const raw = Buffer.from(StellarSdk.StrKey.decodeContract(contractId));
    const buf = Buffer.alloc(40);
    raw.copy(buf, 0);
    buf.writeBigUInt64BE(BigInt(muxIdBigInt), 32);
    return StellarSdk.StrKey.encodeMuxedContract(buf);
  }
  // CAP-0084: Contract ID raw 32 bytes + 8-byte big-endian u64 ID, StrKey version byte (22 << 3 = 176 => 'W')
  const rawContract = Buffer.from(StellarSdk.StrKey.decodeContract(contractId));
  const payload = Buffer.alloc(40);
  rawContract.copy(payload, 0);
  payload.writeBigUInt64BE(BigInt(muxIdBigInt), 32);

  // Version byte for muxed contract ('W' = 22 in base32 alphabet => 22 << 3 = 176 = 0xB0)
  const versionByte = 22 << 3;
  const data = Buffer.concat([Buffer.from([versionByte]), payload]);

  // CRC16-XModem checksum (little-endian)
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

async function main() {
  console.log("=== WICKLESS Live Stellar Testnet (Protocol 30) Deploy ===");

  // 1. Create a fresh Friendbot-funded deployer identity (10,000 XLM)
  const adminKeyName = `wickless_admin_${Date.now()}`;
  runStellar(["keys", "generate", adminKeyName, "--network", "testnet", "--fund"]);
  const adminAddr = runStellar(["keys", "address", adminKeyName]);
  console.log("Admin Address:", adminAddr);

  // Ensure native XLM SAC address
  const nativeToken = runStellar(["contract", "id", "asset", "--asset", "native", "--network", "testnet"]);
  console.log("Native XLM SAC:", nativeToken);

  // 2. Deploy contract (prefer optimized WASM)
  const wasmBytes = fs.readFileSync(WASM_PATH);
  const wasmHash = crypto.createHash("sha256").update(wasmBytes).digest("hex");
  console.log(`Deploying ${path.basename(WASM_PATH)} (${wasmBytes.length} bytes, sha256=${wasmHash})...`);
  const deployOut = execFileSync(
    "bash",
    ["-lc", `stellar contract deploy --wasm '${WASM_PATH}' --source '${adminKeyName}' --network testnet 2>&1`],
    { encoding: "utf8" }
  );
  const cidMatch = deployOut.match(/\b(C[A-Z2-7]{55})\b/);
  if (!cidMatch) throw new Error(`Deploy failed:\n${deployOut}`);
  const contractId = cidMatch[1];
  console.log("Deployed Contract ID:", contractId);

  // 3. Generate 3 real NIST FIPS 204 ML-DSA-65 referee keys + 1 PQ vault key
  const ref1 = ml_dsa65.keygen();
  const ref2 = ml_dsa65.keygen();
  const ref3 = ml_dsa65.keygen();
  const vaultPq = ml_dsa65.keygen();
  const refereesJson = JSON.stringify([
    hexOf(ref1.publicKey),
    hexOf(ref2.publicKey),
    hexOf(ref3.publicKey),
  ]);

  const txHashes = {};

  // 4. Initialize pool with live Reflector + RedStone oracles
  console.log("Initializing pool...");
  const initRes = invokeAndExtractHash(contractId, adminKeyName, "init", [
    "--admin", adminAddr,
    "--token", nativeToken,
    "--oracles", JSON.stringify(ORACLES),
    "--pq_referees", refereesJson,
    "--max_spread_bps", "300",      // 3.0% Testnet spread tolerance across Reflector/RedStone heartbeats
    "--max_stale_sec", "3600",      // 1h Testnet freshness tolerance
    "--base_fee_bps", "15",
    "--bond_amount", "500000000",   // 50 XLM
    "--challenge_window_sec", "60", // 60s demo challenge window
  ]);
  txHashes.init = initRes.txHash;
  console.log("  init tx:", initRes.txHash);

  // 5. Verify LIVE multi-oracle quotes on-chain!
  const btcQuote = invokeContract(contractId, adminKeyName, "get_live_quote", ["--asset", "BTC"], false);
  const ethQuote = invokeContract(contractId, adminKeyName, "get_live_quote", ["--asset", "ETH"], false);
  const xlmQuote = invokeContract(contractId, adminKeyName, "get_live_quote", ["--asset", "XLM"], false);
  const eurQuote = invokeContract(contractId, adminKeyName, "get_live_quote", ["--asset", "EUR"], false);
  console.log("Live Quotes:");
  console.log("  BTC:", btcQuote);
  console.log("  ETH:", ethQuote);
  console.log("  XLM:", xlmQuote);
  console.log("  EUR:", eurQuote);

  // 6. Deposit 6,500 XLM bootstrap + 1,000 XLM via CAP-0084 W... Muxed Contract Address!
  const dep1 = invokeAndExtractHash(contractId, adminKeyName, "deposit_lp", [
    "--from", adminAddr,
    "--amount", "65000000000",
  ]);
  txHashes.deposit_lp = dep1.txHash;
  console.log("  deposit_lp tx:", dep1.txHash);

  const muxW = encodeMuxedContractW(contractId, 42n);
  console.log("  Generated CAP-0084 W... Muxed Address (id=42):", muxW);
  const depMux = invokeAndExtractHash(contractId, adminKeyName, "deposit_lp_muxed", [
    "--from", adminAddr,
    "--mux_dest", muxW,
    "--amount", "10000000000",
  ]);
  txHashes.deposit_lp_muxed = depMux.txHash;
  console.log("  deposit_lp_muxed tx:", depMux.txHash);

  // 7. Launch 3 Flagship Leveraged Tokens (BTC3L, XLM3L, BTC2S)
  const lBtc3l = invokeAndExtractHash(contractId, adminKeyName, "launch_token", [
    "--creator", adminAddr, "--name", "BTC3L", "--asset", "BTC", "--target_lev", "3",
  ]);
  const lXlm3l = invokeAndExtractHash(contractId, adminKeyName, "launch_token", [
    "--creator", adminAddr, "--name", "XLM3L", "--asset", "XLM", "--target_lev", "3",
  ]);
  const lBtc2s = invokeAndExtractHash(contractId, adminKeyName, "launch_token", [
    "--creator", adminAddr, "--name", "BTC2S", "--asset", "BTC", "--target_lev", "-2",
  ]);
  txHashes.launch_btc3l = lBtc3l.txHash;
  txHashes.launch_xlm3l = lXlm3l.txHash;
  txHashes.launch_btc2s = lBtc2s.txHash;

  // 8. Buy 200 XLM of BTC3L live on Testnet
  const buyBtc3l = invokeAndExtractHash(contractId, adminKeyName, "buy_token", [
    "--trader", adminAddr, "--bucket_id", "0", "--amount", "2000000000",
  ]);
  txHashes.buy_btc3l = buyBtc3l.txHash;
  console.log("  buy_btc3l tx:", buyBtc3l.txHash);

  // 9. Create 3 Live Prediction Markets (Up/Down, 4-Bucket Price Range, Bonded Real-World Event)
  const btcParsed = JSON.parse(btcQuote);
  const btcMid = BigInt(btcParsed.median_price_e7);
  const nowSec = Math.max(Math.floor(Date.now() / 1000), Number(btcParsed.latest_ts) + 300);
  const strike1 = btcMid.toString();
  const rangeLow = ((btcMid * 95n) / 100n).toString();
  const rangeHigh = ((btcMid * 105n) / 100n).toString();

  const p0 = invokeAndExtractHash(contractId, adminKeyName, "create_prediction", [
    "--creator", adminAddr,
    "--title", "Will BTC finish above live strike?",
    "--kind", "0",
    "--asset", "BTC",
    "--thresholds_e7", JSON.stringify([strike1]),
    "--outcome_count", "2",
    "--expiry_ts", String(nowSec + 86400),
  ]);
  const p1 = invokeAndExtractHash(contractId, adminKeyName, "create_prediction", [
    "--creator", adminAddr,
    "--title", "BTC 24h Price Range",
    "--kind", "1",
    "--asset", "BTC",
    "--thresholds_e7", JSON.stringify([rangeLow, strike1, rangeHigh]),
    "--outcome_count", "4",
    "--expiry_ts", String(nowSec + 86400),
  ]);
  const p2 = invokeAndExtractHash(contractId, adminKeyName, "create_prediction", [
    "--creator", adminAddr,
    "--title", "Will the Fed cut rates next meeting?",
    "--kind", "2",
    "--asset", "EVENT",
    "--thresholds_e7", "[]",
    "--outcome_count", "2",
    "--expiry_ts", String(nowSec + 86400),
  ]);
  txHashes.create_pred_binary = p0.txHash;
  txHashes.create_pred_range = p1.txHash;
  txHashes.create_pred_event = p2.txHash;

  const bet0 = invokeAndExtractHash(contractId, adminKeyName, "bet_prediction", [
    "--bettor", adminAddr, "--market_id", "0", "--outcome", "0", "--amount", "1000000000",
  ]);
  txHashes.bet_prediction = bet0.txHash;
  console.log("  bet_prediction tx:", bet0.txHash);

  // 10. LIVE Protocol 30 CAP-0087 Post-Quantum ML-DSA-65 Vault Lock + Signed Unlock!
  console.log("Testing LIVE Protocol 30 ML-DSA-65 Vault Lock & Unlock...");
  const enPq = invokeAndExtractHash(contractId, adminKeyName, "enable_pq_vault", [
    "--owner", adminAddr,
    "--pq_pk", hexOf(vaultPq.publicKey),
  ]);
  txHashes.enable_pq_vault = enPq.txHash;

  // Build exact Soroban XDR message: contract_id_xdr || owner_xdr || nonce_be(0) || action_tag(3) || target_id_be(0) || amount_be(0i128)
  const contractXdr = StellarSdk.Address.fromString(contractId).toScVal().toXDR();
  const ownerXdr = StellarSdk.Address.fromString(adminAddr).toScVal().toXDR();
  const nonceBuf = Buffer.alloc(8);
  nonceBuf.writeBigUInt64BE(0n);
  const tagBuf = Buffer.from([3]);
  const targetBuf = Buffer.alloc(4, 0);
  const zeroI128 = Buffer.alloc(16, 0);
  const msgBytes = Buffer.concat([contractXdr, ownerXdr, nonceBuf, tagBuf, targetBuf, zeroI128]);
  const ctxBytes = Buffer.from("WICKLESS-V1-PQ-VAULT", "utf8");

  const pqSig = ml_dsa65.sign(msgBytes, vaultPq.secretKey, { context: ctxBytes });
  console.log("  Generated real NIST FIPS 204 ML-DSA-65 signature bytes:", pqSig.length);

  const unPq = invokeAndExtractHash(contractId, adminKeyName, "unlock_pq_vault", [
    "--owner", adminAddr,
    "--pq_sig", hexOf(pqSig),
  ]);
  txHashes.unlock_pq_vault_mldsa65 = unPq.txHash;
  console.log("  LIVE ML-DSA-65 unlock_pq_vault PASSED! tx:", unPq.txHash);

  // 11. Verify 0-stroop conservation on live Testnet!
  const conserved = invokeContract(contractId, adminKeyName, "check_conservation", [], false);
  console.log("  Live Testnet check_conservation:", conserved);
  if (conserved !== "true") throw new Error(`Conservation check failed: ${conserved}`);

  // Save deployment manifest (zero secret keys!)
  fs.mkdirSync(path.dirname(DEPLOYMENT_OUT), { recursive: true });
  const manifest = {
    network: "testnet",
    protocolVersion: 30,
    rpcUrl: "https://soroban-testnet.stellar.org",
    deployedAt: new Date().toISOString(),
    contractId,
    wasmHash,
    nativeToken,
    muxedDemoAddress: muxW,
    oracles: ORACLES,
    liveQuotes: {
      BTC: JSON.parse(btcQuote),
      ETH: JSON.parse(ethQuote),
      XLM: JSON.parse(xlmQuote),
      EUR: JSON.parse(eurQuote),
    },
    txHashes,
  };
  fs.writeFileSync(DEPLOYMENT_OUT, JSON.stringify(manifest, null, 2) + "\n");
  console.log("\nSaved deployments/testnet.json successfully!");
}

main().catch((err) => {
  console.error("DEPLOY FAILED:", err);
  process.exit(1);
});
