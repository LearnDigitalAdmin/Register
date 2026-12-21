#!/usr/bin/env bash
# One-time: builds the REGISTER_SECRETS bundle (a single JSON secret) from the Paystack key Register already uses.
# Run from the repo root in Git Bash:  bash scripts/setup-fee-secrets.sh
set -euo pipefail
PROJECT="my-register-728ff"
KEY="$(firebase functions:secrets:access PAYSTACK_SECRET_KEY --project "$PROJECT")"
[ -n "$KEY" ] || { echo "Could not read PAYSTACK_SECRET_KEY. Run 'firebase login' and try again."; exit 1; }
node -e 'process.stdout.write(JSON.stringify({PAYSTACK_SECRET_KEY: process.argv[1]}))' "$KEY" \
  | firebase functions:secrets:set REGISTER_SECRETS --data-file - --project "$PROJECT"
echo "Done: REGISTER_SECRETS created."
