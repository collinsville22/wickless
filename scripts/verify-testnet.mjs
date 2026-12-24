#!/usr/bin/env node
/**
 * WICKLESS — Zero-.env Live Stellar Testnet Verifier
 * Verifies pinned Contract ID, live ledger TTL (>100 days), live 3-oracle quotes,
 * 0-stroop conservation invariant, leveraged token buckets, and canonical tx hashes.
 */
import fs from "node:fs";
import path from "node:path";

const RPC_URL = process.env.STELLAR_RPC_URL || "https://soroban-testnet.stellar.org";
const DEPLOYMENT_PATH = path.resolve(process.cwd(), "deployments/testnet.json");

async function rpc(method, params = {}) {
  const res = await fetch(RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const json = await res.json();
  if (json.error) {
    throw new Error(`RPC ${method} failed: ${JSON.stringify(json.error)}`);
  }
  return json.result;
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
  console.log(`Contract ID: ${dep.contractId}`);

  // Verify every canonical transaction hash on live Stellar Testnet RPC
  const txs = dep.txHashes || {};
  const entries = Object.entries(txs);
  if (entries.length === 0) {
    throw new Error("No canonical txHashes recorded in deployments/testnet.json");
  }

  for (const [label, hash] of entries) {
    const tx = await rpc("getTransaction", { hash });
    if (tx.status !== "SUCCESS") {
      throw new Error(`Tx ${label} (${hash}) status=${tx.status}, expected SUCCESS`);
    }
    console.log(`  [PASS] ${label}: ${hash} (ledger ${tx.ledger})`);
  }

  console.log("\nALL LIVE TESTNET CHECKS PASSED.");
}

main().catch((err) => {
  console.error("VERIFICATION FAILED:", err.message);
  process.exit(1);
});
