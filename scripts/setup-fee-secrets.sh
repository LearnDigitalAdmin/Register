#!/usr/bin/env bash
# (Re)builds the REGISTER_SECRETS bundle: one JSON secret holding everything the fee functions need.
# Run from the repo root in Git Bash, passing the key that scripts/add-schoolfee-key.sh printed in the PAY repo:
#     bash scripts/setup-fee-secrets.sh <SCHOOLFEE_API_KEY>
# Safe to run again: it rebuilds the bundle from the Paystack key Register already has plus the values below.
set -euo pipefail
PROJECT="my-register-728ff"
SF_KEY="${1:-}"
[ -n "$SF_KEY" ] || { echo "Usage: bash scripts/setup-fee-secrets.sh <SCHOOLFEE_API_KEY>"; exit 1; }
SF_URL="https://africa-south1-plot-9fd6e.cloudfunctions.net/schoolFeeApi"
KEY="$(firebase functions:secrets:access PAYSTACK_SECRET_KEY --project "$PROJECT")"
[ -n "$KEY" ] || { echo "Could not read PAYSTACK_SECRET_KEY. Run 'firebase login' and try again."; exit 1; }
node -e 'process.stdout.write(JSON.stringify({PAYSTACK_SECRET_KEY: process.argv[1], SCHOOLFEE_API_KEY: process.argv[2], SCHOOLFEE_API_URL: process.argv[3]}))' "$KEY" "$SF_KEY" "$SF_URL" \
  | firebase functions:secrets:set REGISTER_SECRETS --data-file - --project "$PROJECT"
echo "Done: REGISTER_SECRETS updated."
