#!/usr/bin/env bash
set -euo pipefail

echo "=== WICKLESS Day-1 Live Testnet Oracle Probe (Protocol 30) ==="

# Generate a throwaway funded identity if 'probe' does not exist
if ! stellar keys address probe >/dev/null 2>&1; then
  stellar keys generate probe --network testnet --fund
fi

REFLECTOR_CEX="CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63"
REFLECTOR_PULSE="CAVLP5DH2GJPZMVO7IJY4CVOD5MWEFTJFVPD2YY2FQXOQHRGHK4D6HLP"
REFLECTOR_FX="CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W"
REDSTONE_MULTI="CBIHT4HVRIT5OMVLSXZ44J2ZAXYBDDGOSCN3LTN2DOC6SWHDS5IP6BK3"
REDSTONE_BTC="CA4ANRUJLWRNEY6JT46LP2O7YM2R7HJWYWWIQUPW3WQEYXTV7GHIPC3L"
CHAINLINK_PROXY="CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4"

echo ""
echo "--- 1. Reflector CEX ($REFLECTOR_CEX) ---"
stellar contract invoke --id "$REFLECTOR_CEX" --source probe --network testnet -- --help || true
echo "Reflector CEX decimals:"
stellar contract invoke --id "$REFLECTOR_CEX" --source probe --network testnet -- decimals || true
echo "Reflector CEX BTC lastprice:"
stellar contract invoke --id "$REFLECTOR_CEX" --source probe --network testnet -- lastprice --asset '{"Other":"BTC"}' || true
echo "Reflector CEX XLM lastprice:"
stellar contract invoke --id "$REFLECTOR_CEX" --source probe --network testnet -- lastprice --asset '{"Other":"XLM"}' || true
echo "Reflector CEX ETH lastprice:"
stellar contract invoke --id "$REFLECTOR_CEX" --source probe --network testnet -- lastprice --asset '{"Other":"ETH"}' || true

echo ""
echo "--- 2. Reflector Pulse ($REFLECTOR_PULSE) ---"
stellar contract invoke --id "$REFLECTOR_PULSE" --source probe --network testnet -- decimals || true
stellar contract invoke --id "$REFLECTOR_PULSE" --source probe --network testnet -- assets || true

echo ""
echo "--- 3. Reflector FX ($REFLECTOR_FX) ---"
stellar contract invoke --id "$REFLECTOR_FX" --source probe --network testnet -- decimals || true
stellar contract invoke --id "$REFLECTOR_FX" --source probe --network testnet -- lastprice --asset '{"Other":"EUR"}' || true

echo ""
echo "--- 4. RedStone MultiFeed ($REDSTONE_MULTI) ---"
stellar contract invoke --id "$REDSTONE_MULTI" --source probe --network testnet -- --help || true

echo ""
echo "--- 5. RedStone BTC ($REDSTONE_BTC) ---"
stellar contract invoke --id "$REDSTONE_BTC" --source probe --network testnet -- --help || true

echo ""
echo "--- 6. Chainlink Proxy ($CHAINLINK_PROXY) ---"
stellar contract invoke --id "$CHAINLINK_PROXY" --source probe --network testnet -- --help || true
