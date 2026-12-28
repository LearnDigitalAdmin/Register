#!/usr/bin/env bash
# Puts every secret into the single REGISTER_SECRETS JSON, then deploys the functions that use it.
# Run from the repo root in Git Bash:   bash scripts/move-secrets.sh
# Safe to run again. Values are never printed. It does not delete the old secrets.
set -euo pipefail
PROJECT="my-register-728ff"
NAMES="HP_SMS_USERID HP_SMS_PASSWORD HP_SMS_APIKEY HP_SMS_SENDERID PAYSTACK_SECRET_KEY OTP_PEPPER"
FUNCTIONS="registerScheduler requestSettlementOtp checkSettlementStatus recheckInsufficientSchedulesOnTopUp listFeeBanks saveSettlementAccount adminRequestFeePayment sendFeeStructureSms sendSms chargeSmsTopUp deskdelegate sendPhoneOtp verifyPhoneOtp"
umask 077
TMP=".secrets-tmp.$$"; ERR=".secrets-err.$$"
trap 'rm -f "$TMP" "$ERR"' EXIT

# Prints a secret's value, or nothing if it does not exist. Any other failure stops the script, so nothing is overwritten.
get() {
  local out
  if out="$(firebase functions:secrets:access "$1" --project "$PROJECT" 2>"$ERR")"; then printf '%s' "$out"
  elif grep -qiE "not ?found|404" "$ERR"; then :
  else echo "Could not read $1:" >&2; cat "$ERR" >&2; exit 1; fi
}

export CURRENT="$(get REGISTER_SECRETS)"
for n in $NAMES; do v="$(get "$n")"; export "OLD_$n=$v"; done

NAMES="$NAMES" node -e '
  const out = JSON.parse(process.env.CURRENT.trim() || "{}");
  for (const n of process.env.NAMES.split(" ")) {
    const old = (process.env["OLD_" + n] || "").trim();
    if (!old) continue;
    if (out[n] && out[n] !== old) { console.error(n + " differs between REGISTER_SECRETS and its own secret. Decide which is right, then delete or fix the other."); process.exit(1); }
    out[n] = old;
  }
  out.OTP_PEPPER ||= require("crypto").randomBytes(32).toString("hex");
  const missing = ["HP_SMS_USERID", "HP_SMS_PASSWORD", "HP_SMS_APIKEY", "HP_SMS_SENDERID", "PAYSTACK_SECRET_KEY"].filter((n) => !out[n]);
  if (missing.length) { console.error("Missing values: " + missing.join(", ")); process.exit(1); }
  process.stdout.write(JSON.stringify(out));
  console.error("Bundle keys: " + Object.keys(out).join(", "));
' > "$TMP"

firebase functions:secrets:set REGISTER_SECRETS --data-file "$TMP" --project "$PROJECT"
firebase deploy --project "$PROJECT" --only "$(printf 'functions:%s,' $FUNCTIONS | sed 's/,$//')"
