#!/usr/bin/env bash
# Deploys Cloud Functions a few at a time, so a release never exceeds the regional Cloud Run CPU quota.
#   bash scripts/deploy-functions.sh sendSms saveFeeSettings    # only these
#   bash scripts/deploy-functions.sh --all                      # every function in the code
# Optional: BATCH=4 PAUSE=20 RETRIES=2 BATCH_TIMEOUT=900 PROJECT=my-register-728ff
# It only ever deploys the functions named, so it never deletes anything.
set -uo pipefail

PROJECT="${PROJECT:-my-register-728ff}"
BATCH="${BATCH:-4}"
PAUSE="${PAUSE:-20}"
RETRIES="${RETRIES:-2}"
BATCH_TIMEOUT="${BATCH_TIMEOUT:-900}"
export FUNCTIONS_DISCOVERY_TIMEOUT="${FUNCTIONS_DISCOVERY_TIMEOUT:-60}"

cd "$(dirname "$0")/.." || exit 1
[ "$#" -gt 0 ] || { echo "Usage: bash scripts/deploy-functions.sh <functionName...> | --all"; exit 1; }
[ "$BATCH" -ge 1 ] 2>/dev/null || { echo "BATCH must be 1 or more"; exit 1; }

if [ "$1" = "--all" ]; then
  npm --prefix functions run build || exit 1
  LIST="$(cd functions && node -e 'const m=require("./lib/index.js");process.stdout.write(Object.keys(m).filter(k=>m[k]&&m[k].__endpoint).join(" "))')" || exit 1
  read -r -a NAMES <<< "$LIST"
else
  NAMES=("$@")
fi
TOTAL=${#NAMES[@]}
[ "$TOTAL" -gt 0 ] || { echo "No functions found."; exit 1; }

FAILED=()
for ((i = 0; i < TOTAL; i += BATCH)); do
  GROUP=("${NAMES[@]:i:BATCH}")
  ONLY="$(printf 'functions:%s,' "${GROUP[@]}")"
  ONLY="${ONLY%,}"
  ok=0
  for ((try = 1; try <= RETRIES + 1; try++)); do
    echo
    echo "=== $((i + 1))-$((i + ${#GROUP[@]})) of $TOTAL (attempt $try): ${GROUP[*]}"
    if timeout --foreground -k 30 "$BATCH_TIMEOUT" firebase deploy --only "$ONLY" --project "$PROJECT" --non-interactive; then
      ok=1
      break
    fi
    [ "$try" -le "$RETRIES" ] && { echo "Batch failed. Waiting $((60 * try))s..."; sleep $((60 * try)); }
  done
  [ "$ok" -eq 1 ] || FAILED+=("${GROUP[@]}")
  [ $((i + BATCH)) -lt "$TOTAL" ] && sleep "$PAUSE"
done

echo
if [ "${#FAILED[@]}" -gt 0 ]; then
  echo "NOT fully deployed. Run again with:"
  echo "  bash scripts/deploy-functions.sh ${FAILED[*]}"
  exit 1
fi
echo "All $TOTAL function(s) deployed."
