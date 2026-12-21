import { defineSecret } from "firebase-functions/params";

/**
 * One Secret Manager secret, `REGISTER_SECRETS`, holding every secret the fee functions need as a JSON object:
 *   { "PAYSTACK_SECRET_KEY": "sk_live_..." }
 * Bind REGISTER_SECRETS_BUNDLE on a function and read values with bundleSecret(NAME).value(). Create it once with
 * scripts/setup-fee-secrets.sh. (The older individually-defined secrets keep working; new code uses the bundle.)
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
