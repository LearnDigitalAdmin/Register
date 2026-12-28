import { defineSecret } from "firebase-functions/params";

/**
 * The ONE Secret Manager secret, `REGISTER_SECRETS`, holding every secret as a JSON object:
 *   HP_SMS_USERID, HP_SMS_PASSWORD, HP_SMS_APIKEY, HP_SMS_SENDERID, PAYSTACK_SECRET_KEY, OTP_PEPPER,
 *   SCHOOLFEE_API_KEY, SCHOOLFEE_API_URL
 * Bind REGISTER_SECRETS_BUNDLE on every function that needs any of them. Build it with scripts/move-secrets.sh.
 */
export const REGISTER_SECRETS_BUNDLE = defineSecret("REGISTER_SECRETS");

let rawCache: string | undefined;
let parsed: Record<string, string> = {};
function readBundle(): Record<string, string> {
  const raw = REGISTER_SECRETS_BUNDLE.value();
  if (!raw) return {};
  if (raw !== rawCache) { parsed = JSON.parse(raw) as Record<string, string>; rawCache = raw; }
  return parsed;
}
export function bundleSecret(name: string): { readonly name: string; value(): string } {
  return { name, value: () => readBundle()[name] ?? process.env[name] ?? "" };
}
