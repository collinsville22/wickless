#!/usr/bin/env bash
set -euo pipefail

echo "=== WICKLESS Live Stellar Testnet Multi-Oracle Probe (Protocol 30) ==="

# Generate a throwaway funded identity if 'probe' does not exist
if ! stellar keys address probe >/dev/null 2>&1; then
  stellar keys generate probe --network testnet --fund
fi

REFLECTOR_CEX="CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63"
REFLECTOR_FX="CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W"
REDSTONE_BTC="CA4ANRUJLWRNEY6JT46LP2O7YM2R7HJWYWWIQUPW3WQEYXTV7GHIPC3L"
REDSTONE_ETH="CBCT7A5D5SBYUNXYD223N7ODZGENYJPEK32XNVWM3DJ4YFIWQGZUHWIM"

echo ""
echo "--- 1. Reflector CEX ($REFLECTOR_CEX) ---"
stellar contract invoke --id "$REFLECTOR_CEX" --source probe --network testnet -- decimals || true
for SYM in BTC ETH SOL XLM; do
  echo "Reflector CEX $SYM lastprice:"
  stellar contract invoke --id "$REFLECTOR_CEX" --source probe --network testnet -- lastprice --asset "{\"Other\":\"$SYM\"}" || true
done

echo ""
echo "--- 2. Reflector FX ($REFLECTOR_FX) ---"
stellar contract invoke --id "$REFLECTOR_FX" --source probe --network testnet -- decimals || true
for SYM in XAU EUR GBP; do
  echo "Reflector FX $SYM lastprice:"
  stellar contract invoke --id "$REFLECTOR_FX" --source probe --network testnet -- lastprice --asset "{\"Other\":\"$SYM\"}" || true
done

echo ""
echo "--- 3. RedStone BTC ($REDSTONE_BTC) ---"
stellar contract invoke --id "$REDSTONE_BTC" --source probe --network testnet -- read_price_and_timestamp || true

echo ""
echo "--- 4. RedStone ETH ($REDSTONE_ETH) ---"
stellar contract invoke --id "$REDSTONE_ETH" --source probe --network testnet -- read_price_and_timestamp || true
