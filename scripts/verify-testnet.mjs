#!/usr/bin/env node
/**
 * WICKLESS — Zero-.env Live Stellar Testnet Verifier
 *
 * Verifies:
 * 1. Live Stellar Testnet RPC Protocol >= 30
 * 2. Pinned Contract ID & every canonical txHash in deployments/testnet.json
 *    (Soroban RPC getTransaction with automatic Horizon fallback past 24h RPC retention!)
 * 3. When @stellar/stellar-sdk is available (CI / apps/web): live on-chain
 *    check_conservation() === true, live multi-oracle BTC quote, live pool state,
 *    and contract instance TTL (>100 days).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const RPC_URL = process.env.STELLAR_RPC_URL || "https://soroban-testnet.stellar.org";
const HORIZON_URL = process.env.STELLAR_HORIZON_URL || "https://horizon-testnet.stellar.org";
const DEPLOYMENT_PATH = path.join(REPO_ROOT, "deployments/testnet.json");

async function rpc(method, params = {}) {
  const res = await fetch(RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!res.ok) {
    throw new Error(`RPC ${method} HTTP ${res.status}`);
  }
  const json = await res.json();
  if (json.error) {
    throw new Error(`RPC ${method} failed: ${JSON.stringify(json.error)}`);
  }
  return json.result;
}

async function fetchWithRetry(url, attempts = 3) {
  let lastStatus = 0;
  for (let i = 0; i < attempts; i++) {
    const res = await fetch(url);
    if (res.ok) return res;
    lastStatus = res.status;
    if (res.status !== 429 && res.status < 500) return res;
    if (i < attempts - 1) {
      await new Promise((r) => setTimeout(r, 400 * Math.pow(2, i)));
    }
  }
  return { ok: false, status: lastStatus };
}

async function verifyTx(label, hash) {
  const tx = await rpc("getTransaction", { hash });
  if (tx.status === "SUCCESS") {
    return { label, hash, ledger: tx.ledger, source: "rpc" };
  }
  if (tx.status === "NOT_FOUND") {
    // Soroban RPC retains ~24h of tx history; fall back to permanent Testnet Horizon archive
    const hRes = await fetchWithRetry(`${HORIZON_URL}/transactions/${encodeURIComponent(hash)}`);
    if (!hRes.ok) {
      throw new Error(`Tx ${label} (${hash}) not found on RPC or Horizon (HTTP ${hRes.status})`);
    }
    const hJson = await hRes.json();
    if (hJson.successful !== true) {
      throw new Error(`Tx ${label} (${hash}) Horizon successful=${hJson.successful}, expected true`);
    }
    return { label, hash, ledger: hJson.ledger, source: "horizon" };
  }
  throw new Error(`Tx ${label} (${hash}) status=${tx.status}, expected SUCCESS`);
}

async function runPool(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return results;
}

async function loadOptionalStellarSdk() {
  const candidates = [
    path.join(REPO_ROOT, "apps/web/node_modules/@stellar/stellar-sdk/lib/esm/index.js"),
    path.join(REPO_ROOT, "node_modules/@stellar/stellar-sdk/lib/esm/index.js"),
    path.join(REPO_ROOT, "apps/web/node_modules/@stellar/stellar-sdk/lib/index.js"),
    path.join(REPO_ROOT, "node_modules/@stellar/stellar-sdk/lib/index.js"),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      return await import(pathToFileURL(p).href);
    }
  }
  try {
    return await import("@stellar/stellar-sdk");
  } catch {
    return null;
  }
}

async function verifyLiveContractState(sdk, contractId, latestLedger) {
  const server = new sdk.rpc.Server(RPC_URL);
  const dummy = new sdk.Account("GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7", "0");
  const contract = new sdk.Contract(contractId);

  const read = async (method, args = []) => {
    const tx = new sdk.TransactionBuilder(dummy, {
      fee: "100",
      networkPassphrase: sdk.Networks.TESTNET,
    })
      .addOperation(contract.call(method, ...args))
      .setTimeout(30)
      .build();
    const sim = await server.simulateTransaction(tx);
    if (sdk.rpc.Api.isSimulationError(sim) || !sim.result?.retval) {
      throw new Error(`simulate(${method}) failed: ${sim.error || "no retval"}`);
    }
    return sdk.scValToNative(sim.result.retval);
  };

  // 1. Check live 0-stroop conservation invariant
  const conserved = await read("check_conservation");
  if (conserved !== true) {
    throw new Error(`Live check_conservation() returned ${conserved}, expected true`);
  }

  // 2. Check live pool state & multi-oracle BTC quote
  const state = await read("get_state");
  const btcQuote = await read("get_live_quote", [sdk.nativeToScVal("BTC", { type: "symbol" })]);
  console.log(
    `  [LIVE] check_conservation=true | LP=${(Number(state.lp_xlm) / 1e7).toFixed(2)} XLM | Buckets=${state.next_bucket_id} | Predictions=${state.next_prediction_id}`
  );
  console.log(
    `  [LIVE] BTC Multi-Oracle: $${(Number(btcQuote.median_price_e7) / 1e7).toFixed(2)} (${btcQuote.sources_used} sources, spread ${btcQuote.spread_bps} bps)`
  );

  // 3. Check live contract instance TTL (>100 days remaining = >1,728,000 ledgers)
  const instanceKey = sdk.xdr.LedgerKey.contractData(
    new sdk.xdr.LedgerKeyContractData({
      contract: sdk.Address.fromString(contractId).toScAddress(),
      key: sdk.xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: sdk.xdr.ContractDataDurability.persistent,
    })
  );
  const entryRes = await server.getLedgerEntries(instanceKey);
  const entry = entryRes.entries?.[0];
  if (!entry || !entry.liveUntilLedgerSeq) {
    throw new Error("Contract instance ledger entry not found on Testnet");
  }
  const remainingLedgers = entry.liveUntilLedgerSeq - latestLedger;
  const remainingDays = (remainingLedgers * 5) / 86400;
  console.log(
    `  [LIVE] Instance TTL: liveUntil=${entry.liveUntilLedgerSeq} (~${remainingDays.toFixed(1)} days remaining)`
  );
  if (remainingLedgers < 1_728_000) {
    throw new Error(`Instance TTL too low: ${remainingDays.toFixed(1)} days (<100 days)`);
  }
}

async function main() {
  console.log("=== WICKLESS Live Stellar Testnet Verification ===");
  const ledger = await rpc("getLatestLedger");
  console.log(`Testnet RPC: ${RPC_URL}`);
  console.log(`Protocol Version: ${ledger.protocolVersion} | Latest Ledger: ${ledger.sequence}`);

  if (ledger.protocolVersion < 30) {
    throw new Error(`Expected Protocol >= 30, got ${ledger.protocolVersion}`);
  }

  if (!fs.existsSync(DEPLOYMENT_PATH)) {
    throw new Error(`Missing ${DEPLOYMENT_PATH} — run deployment first.`);
  }

  const dep = JSON.parse(fs.readFileSync(DEPLOYMENT_PATH, "utf8"));
  if (!dep.contractId || !dep.contractId.startsWith("C")) {
    throw new Error("Invalid contractId in deployments/testnet.json");
  }
  const webDeployPath = path.join(REPO_ROOT, "apps/web/src/lib/deployment.ts");
  if (fs.existsSync(webDeployPath)) {
    const webDeploySrc = fs.readFileSync(webDeployPath, "utf8");
    if (!webDeploySrc.includes(dep.contractId) || !webDeploySrc.includes(dep.nativeToken)) {
      throw new Error("apps/web/src/lib/deployment.ts is out of sync with deployments/testnet.json");
    }
  }
  console.log(`Contract ID: ${dep.contractId}`);

  // Verify live contract state, conservation, oracle & TTL when SDK is available
  const sdk = await loadOptionalStellarSdk();
  if (sdk) {
    await verifyLiveContractState(sdk, dep.contractId, ledger.sequence);
  } else if (process.env.CI) {
    throw new Error(
      "@stellar/stellar-sdk not found in CI — cannot verify live conservation, oracles, or TTL."
    );
  } else {
    console.warn(
      "  [WARN] @stellar/stellar-sdk not installed; skipped live conservation/oracle/TTL checks (run `npm --prefix apps/web install` first)."
    );
  }

  // Verify every canonical transaction hash on live Stellar Testnet (RPC + Horizon fallback)
  const entries = Object.entries(dep.txHashes || {});
  if (entries.length === 0) {
    throw new Error("No canonical txHashes recorded in deployments/testnet.json");
  }
  if (dep.totalVerifiedTxs && dep.totalVerifiedTxs !== entries.length) {
    throw new Error(
      `Manifest totalVerifiedTxs (${dep.totalVerifiedTxs}) !== txHashes count (${entries.length})`
    );
  }

  const verified = await runPool(entries, 5, ([label, hash]) => verifyTx(label, hash));
  for (const v of verified) {
    console.log(`  [PASS:${v.source}] ${v.label}: ${v.hash} (ledger ${v.ledger})`);
  }

  console.log(`\nALL ${verified.length} LIVE TESTNET CHECKS PASSED.`);
}

main().catch((err) => {
  console.error("VERIFICATION FAILED:", err.message);
  process.exit(1);
});
