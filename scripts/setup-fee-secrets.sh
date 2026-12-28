#!/usr/bin/env bash
# Sets the school fee API key inside REGISTER_SECRETS, keeping every other key in it.
#     bash scripts/setup-fee-secrets.sh <SCHOOLFEE_API_KEY>
set -euo pipefail
PROJECT="my-register-728ff"
export SF_KEY="${1:-}"
[ -n "$SF_KEY" ] || { echo "Usage: bash scripts/setup-fee-secrets.sh <SCHOOLFEE_API_KEY>"; exit 1; }
export CURRENT="$(firebase functions:secrets:access REGISTER_SECRETS --project "$PROJECT")"
[ -n "$CURRENT" ] || { echo "Could not read REGISTER_SECRETS. Run scripts/move-secrets.sh first."; exit 1; }
node -e 'process.stdout.write(JSON.stringify({ ...JSON.parse(process.env.CURRENT), SCHOOLFEE_API_KEY: process.env.SF_KEY, SCHOOLFEE_API_URL: "https://africa-south1-plot-9fd6e.cloudfunctions.net/schoolFeeApi" }))' \
  | firebase functions:secrets:set REGISTER_SECRETS --data-file - --project "$PROJECT"
echo "Done. Redeploy the fee functions to pick up the new value."
